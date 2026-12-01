// Запуск: node server.mjs. Нужен Node.js 24 или новее.
import express from "express";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { handleApi, seedProducts } from "./server/api.mjs";
import { cors, localClientOrigins } from "./server/cors.mjs";
import { createMailer } from "./server/mail.mjs";
const root = dirname(fileURLToPath(import.meta.url));
// Настройки SMTP и прокси лежат в файле .env (его нет в репозитории).
try {
  process.loadEnvFile(resolve(root, ".env"));
} catch {}
export function openDatabase(path = resolve(root, "data/soundcore.sqlite")) {
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new DatabaseSync(path);
  sqlite.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
  const initialized = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'")
    .get();
  if (!initialized) sqlite.exec(readFileSync(resolve(root, "database/schema.sql"), "utf8"));
  sqlite.exec(readFileSync(resolve(root, "database/admin.sql"), "utf8"));
  sqlite.exec(readFileSync(resolve(root, "database/features.sql"), "utf8"));
  // Обращения: имя отправителя добавлено позже, поэтому колонку при необходимости создаём.
  if (!sqlite.prepare("PRAGMA table_info(support_messages)").all().some((c) => c.name === "name"))
    sqlite.exec("ALTER TABLE support_messages ADD COLUMN name TEXT NOT NULL DEFAULT ''");
  // Подтверждение почты: уже существующие аккаунты считаются подтверждёнными (DEFAULT 1).
  if (!sqlite.prepare("PRAGMA table_info(users)").all().some((c) => c.name === "email_verified"))
    sqlite.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1");
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let args = [];
      const wrapper = {
        bind(...values) {
          args = values;
          return wrapper;
        },
        async first() {
          return stmt.get(...args) || null;
        },
        async all() {
          return { results: stmt.all(...args) };
        },
        async run() {
          const r = stmt.run(...args);
          return { meta: { changes: Number(r.changes) } };
        },
        execute() {
          const r = stmt.run(...args);
          return { meta: { changes: Number(r.changes) } };
        },
      };
      return wrapper;
    },
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const s of statements) results.push(s.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      sqlite.close();
    },
  };
  return db;
}
export async function startServer({
  port = 8000,
  host = "127.0.0.1",
  databasePath,
  allowedOrigins = localClientOrigins,
  mailer = createMailer(),
} = {}) {
  const db = openDatabase(databasePath);
  await seedProducts(db);
  const app = express();
  app.disable("x-powered-by");
  // За прокси (Render, Netlify и т. п.) запустите с TRUST_PROXY=1, чтобы лимиты шли по реальному IP.
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    next();
  });
  const apiOrigin = (req) => new URL(`${req.protocol}://${req.get("Host")}`).origin;
  app.use(
    "/api",
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      cors(req, res, next, apiOrigin(req), allowedOrigins);
    },
    express.raw({ type: () => true, limit: 850000, inflate: false }),
    async (req, res) => {
      const url = new URL(apiOrigin(req) + req.originalUrl);
      const request = new Request(url, {
        method: req.method,
        headers: { ...req.headers, "x-client-ip": req.ip || "local" },
        body: req.body?.length && !["GET", "HEAD"].includes(req.method) ? req.body : undefined,
      });
      const response = await handleApi(request, db, allowedOrigins, mailer);
      res.status(response.status).set(Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    },
    (error, req, res, next) => {
      const status = error.status >= 400 && error.status < 500 ? error.status : 500;
      const message = status === 413 ? "Слишком большой запрос." : "Не удалось обработать запрос.";
      res.status(status).json({ error: message });
    },
  );
  app.use(express.static(resolve(root, "public"), { redirect: false }));
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, host, (error) => (error ? reject(error) : resolve(listener)));
  }).catch((error) => {
    db.close();
    throw error;
  });
  return { server, db };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2),
    value = (key, fallback) => (args.includes(key) ? args[args.indexOf(key) + 1] : fallback);
  const port = Number(value("--port", process.env.PORT || 8000));
  // На хостинге (задан PORT) слушаем все интерфейсы, локально — только 127.0.0.1.
  const host = value("--host", value("--hostname", process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1")));
  const extraOrigins = args.flatMap((arg, i) =>
    arg === "--cors-origin" ? [new URL(args[i + 1]).origin] : [],
  );
  // Адреса фронтенда на другом домене (например, Netlify), через запятую.
  const envOrigins = (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => new URL(value).origin);
  await startServer({
    port,
    host,
    // Путь к файлу базы; на хостинге укажите каталог с постоянным диском.
    databasePath: process.env.DATABASE_PATH || undefined,
    allowedOrigins: [...localClientOrigins, ...extraOrigins, ...envOrigins],
  });
  console.log(`SoundCore: http://localhost:${port}`);
  console.log(
    createMailer().enabled
      ? "Почта: отправка подключена."
      : "Почта: не настроена, письма выводятся в этот терминал (см. .env.example).",
  );
}
