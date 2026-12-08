// Один API для локальной SQLite и облачной D1 (совместимой с SQLite).
import { initialProducts } from "../database/products.mjs";
import { allowsOrigin } from "./cors.mjs";
import { orderMail, resetCodeMail, verifyMail } from "./mail.mjs";
const encoder = new TextEncoder();
// Таблицы сайта: их нельзя удалить из консоли, иначе сайт перестанет работать.
const DB_TABLES = [
  "users", "orders", "products", "support_messages", "user_state",
  "email_verifications", "password_resets", "admins", "sessions", "rate_limits",
];
const CORE_TABLES = new Set([...DB_TABLES, "settings"]);
// Временные таблицы можно очищать целиком; в остальных DELETE требует WHERE.
const CLEARABLE_TABLES = new Set([
  "support_messages", "email_verifications", "password_resets", "sessions", "rate_limits",
]);
const SECRET_COLUMNS = /password_hash|recovery_hash|token_hash|code_hash/i;
const hex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
async function digest(value) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function passwordHash(password, salt = randomToken()) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(salt), iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  return salt + ":" + hex(bits);
}
function equal(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
async function verify(password, hash) {
  return equal(await passwordHash(password, hash.split(":")[0]), hash);
}
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, isAdmin: Boolean(u.isAdmin) });
function fail(message, status = 400, extra = undefined) {
  throw Object.assign(new Error(message), { status, extra });
}
function text(value, min, max) {
  if (typeof value !== "string" || value.trim().length < min || value.length > max)
    fail("Проверьте заполненные поля.");
  return value.trim();
}
function password(value, strong = false) {
  if (typeof value !== "string" || value.length < 8 || value.length > 100)
    fail("Пароль должен содержать от 8 до 100 символов.");
  if (strong && !/^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])[^\s]{8,100}$/.test(value))
    fail(
      "Пароль: от 8 до 100 символов, заглавная и строчная латинские буквы, минимум одна цифра, без пробелов.",
    );
  return value;
}
function email(value) {
  const v = text(value, 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) fail("Введите правильный email.");
  return v;
}
// Казахстанский номер: +7 7XX XXX-XX-XX. Принимаем +7…, 8…, 7… и ввод с пробелами и скобками.
function kzPhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 11 && /^[78]7/.test(digits)) digits = digits.slice(1);
  if (!/^7\d{9}$/.test(digits)) fail("Введите казахстанский номер в формате +7 7XX XXX-XX-XX.");
  return `+7 ${digits.slice(0, 3)} ${digits.slice(3, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
}
const DELIVERY_METHODS = ["courier", "pickup"];
// Конструкция исходных моделей: нужна фильтру по типу и для баз, созданных до её появления.
const seedConstruction = new Map(
  initialProducts.map((p) => [p.id + "|" + p.name, p.specs["Конструкция"]]),
);
const hasConstruction = (specs) =>
  Object.keys(specs || {}).some((k) => /конструкц|тип наушников/i.test(k));
function productFromRow(row) {
  const { id, brand, name, price } = row;
  const product = { ...JSON.parse(row.details), id, brand, name, price };
  const construction = seedConstruction.get(id + "|" + name);
  if (construction && !hasConstruction(product.specs))
    product.specs = { Конструкция: construction, ...product.specs };
  return product;
}
export async function seedProducts(db) {
  // Маркер импорта не позволяет восстановить удалённый каталог при перезапуске.
  if (await db.prepare("SELECT value FROM settings WHERE key='catalog_seeded'").first()) return;
  const row = await db.prepare("SELECT COUNT(*) AS count FROM products").first();
  const statements = row.count
    ? []
    : initialProducts.map((p) =>
        db
          .prepare("INSERT OR IGNORE INTO products(id,brand,name,price,details) VALUES(?,?,?,?,?)")
          .bind(p.id, p.brand, p.name, p.price, JSON.stringify(p)),
      );
  statements.push(
    db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES('catalog_seeded','1')"),
  );
  await db.batch(statements);
}
function validateProduct(input) {
  const field = (value, min, max) => {
    const v = text(value, min, max);
    if (/[<>]/.test(v)) fail("В текстовых полях нельзя использовать угловые скобки.");
    return v;
  };
  const price = Number(input.price),
    old = Number(input.old || 0);
  if (
    !Number.isSafeInteger(price) ||
    price < 1 ||
    price > 100000000 ||
    !Number.isSafeInteger(old) ||
    old < 0 ||
    old > 100000000
  )
    fail("Укажите целую положительную цену в тенге.");
  if (input.sale && old <= price) fail("Для скидки старая цена должна быть больше текущей.");
  const img = field(input.img, 1, 600000);
  if (
    !/^[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/.test(img) &&
    !/^https:\/\/[^\s"'<>]+$/.test(img) &&
    !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(img)
  )
    fail("Используйте HTTPS-ссылку, изображение JPG/PNG/WebP или имя существующего файла.");
  const source = input.source ? field(input.source, 1, 2048) : "";
  if (source && !/^https:\/\/[^\s"'<>]+$/.test(source))
    fail("Ссылка производителя должна начинаться с https://.");
  if (!Array.isArray(input.specs) || input.specs.length < 1 || input.specs.length > 40)
    fail("Добавьте от 1 до 40 характеристик.");
  const specs = {};
  for (const row of input.specs) {
    const key = field(row.key, 1, 100),
      value = field(row.value, 1, 500);
    if (["__proto__", "constructor", "prototype"].includes(key) || Object.hasOwn(specs, key))
      fail("Названия характеристик не должны повторяться.");
    specs[key] = value;
  }
  return {
    brand: field(input.brand, 1, 60),
    name: field(input.name, 1, 120),
    price,
    old,
    img,
    source,
    desc: field(input.desc, 1, 150),
    highlight: field(input.highlight, 1, 200),
    overview: field(input.overview, 1, 4000),
    color: field(input.color || "Не указан", 1, 80),
    new: input.new === true,
    sale: input.sale === true,
    rating: "",
    specs,
  };
}
// ADMIN_EMAILS=a@x.kz,b@x.kz — владелец сайта выдаёт права администратора без консоли.
// Права получает только аккаунт с подтверждённой почтой, поэтому адрес нельзя «занять» заранее.
const adminEmails = () =>
  (globalThis.process?.env?.ADMIN_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
const RESET_MINUTES = 10;
const VERIFY_MINUTES = 15;
// Шестизначный код без смещения распределения.
function sixDigitCode() {
  const limit = 4294000000; // наибольшее кратное 10^6 ниже 2^32
  let n;
  do n = crypto.getRandomValues(new Uint32Array(1))[0];
  while (n >= limit);
  return String(n % 1000000).padStart(6, "0");
}
export async function handleApi(request, db, allowedOrigins = [], mailer = null) {
  const url = new URL(request.url);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
  try {
    const now = Date.now();
    const route = url.pathname.replace(/^\/api/, "");
    const method = request.method;
    const origin = request.headers.get("origin");
    if (origin && !allowsOrigin(origin, url.origin, allowedOrigins))
      fail("Недопустимый источник запроса.", 403);
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method))
      fail("Метод запроса не поддерживается.", 405);
    let body = {};
    if (method !== "GET" && (method !== "DELETE" || request.body !== null)) {
      const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (type !== "application/json") fail("Ожидается JSON.", 415);
      const raw = await request.text();
      if (raw.length > 850000) fail("Слишком большой запрос.", 413);
      try {
        body = JSON.parse(raw);
      } catch {
        fail("Неверный формат запроса.");
      }
      if (!body || Array.isArray(body) || typeof body !== "object")
        fail("Неверный формат запроса.");
    }
    const token = request.headers
      .get("cookie")
      ?.match(/(?:^|;\s*)sc_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const tokenHash = token ? await digest(token) : "";
    const current = token
      ? await db
          .prepare(
            "SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?",
          )
          .bind(tokenHash, now)
          .first()
      : null;
    if (current)
      current.isAdmin = Boolean(
        await db.prepare("SELECT user_id FROM admins WHERE user_id=?").bind(current.id).first(),
      );
    const requireAdmin = () => {
      if (!current) fail("Сначала войдите в аккаунт.", 401);
      if (!current.isAdmin) fail("Доступ разрешён только администратору.", 403);
    };
    // IP клиента подставляет server.mjs; за прокси Cloudflare берём его заголовок.
    const clientIp =
      request.headers.get("x-client-ip") || request.headers.get("cf-connecting-ip") || "local";
    const requireUser = () => {
      if (!current) fail("Войдите в аккаунт.", 401);
      return current;
    };
    const cookie = (value, age) => {
      headers["Set-Cookie"] =
        `sc_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${url.protocol === "https:" ? "; Secure" : ""}`;
    };
    async function session(u) {
      const raw = randomToken();
      const result = await db
        .prepare(
          "INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,id,? FROM users WHERE id=? AND password_hash=?",
        )
        .bind(await digest(raw), now + 7 * 86400000, u.id, u.password_hash)
        .run();
      if (!result.meta.changes) fail("Пароль уже изменён. Войдите снова.", 401);
      cookie(raw, 7 * 86400);
    }
    async function throttle(key, max = 10) {
      const k = await digest(key);
      await db
        .prepare(
          "INSERT INTO rate_limits(key,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN expires_at<? THEN 1 ELSE attempts+1 END, expires_at=CASE WHEN expires_at<? THEN excluded.expires_at ELSE expires_at END",
        )
        .bind(k, now + 15 * 60000, now, now)
        .run();
      const row = await db.prepare("SELECT attempts FROM rate_limits WHERE key=?").bind(k).first();
      if (row.attempts > max) fail("Слишком много попыток. Повторите через 15 минут.", 429);
    }
    // Код подтверждения email: хранится только хеш, срок 15 минут, до 5 попыток.
    async function sendVerification(address) {
      const code = sixDigitCode();
      await db
        .prepare(
          "INSERT INTO email_verifications(email,code_hash,expires_at,attempts) VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0",
        )
        .bind(address, await digest("verify:" + address + ":" + code), now + VERIFY_MINUTES * 60000)
        .run();
      mailer.send({ to: address, ...verifyMail(code, VERIFY_MINUTES) }).catch((error) => {
        console.error("Не удалось отправить код подтверждения:", error.message);
      });
    }
    const grantListedAdmin = async (u) => {
      if (u.email_verified && adminEmails().includes(u.email))
        await db.prepare("INSERT OR IGNORE INTO admins(user_id) VALUES(?)").bind(u.id).run();
    };
    if (route.startsWith("/admin/")) {
      requireAdmin();
      await seedProducts(db);
      if (route === "/admin/db" && method === "GET") {
        // Просмотр базы только для чтения: имена таблиц заданы списком, секретные поля скрыты.
        const tables = DB_TABLES;
        const secret = new Set(["password_hash", "recovery_hash", "token_hash", "code_hash", "key"]);
        const out = [];
        for (const name of tables) {
          try {
            const total = (await db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).first()).n;
            const { results } = await db
              .prepare(`SELECT rowid AS __rowid, * FROM ${name} ORDER BY rowid DESC LIMIT 20`)
              .all();
            const ids = results.map((r) => r.__rowid);
            const columns = results.length ? Object.keys(results[0]).filter((c) => c !== "__rowid") : [];
            const rows = results.map((r) =>
              columns.map((c) => {
                if (secret.has(c)) return "•••• (хеш скрыт)";
                const v = r[c];
                return typeof v === "string" && v.length > 160 ? v.slice(0, 160) + "…" : v;
              }),
            );
            out.push({
              name,
              total,
              columns,
              rows,
              ids,
              locked: columns.filter((c) => secret.has(c)),
              editable: name !== "products",
            });
          } catch {
            out.push({ name, total: 0, columns: [], rows: [], missing: true });
          }
        }
        return reply({ tables: out });
      }
      if (route === "/admin/db/row" && method === "POST") {
        // Правка и удаление строки таблицы из админ-панели. Товары правятся в разделе «Товары».
        const name = String(body.table || "");
        if (!DB_TABLES.includes(name)) fail("Неизвестная таблица.");
        if (name === "products") fail("Товары редактируются в разделе «Товары» выше.");
        const rowid = Number(body.rowid);
        if (!Number.isSafeInteger(rowid)) fail("Неверная строка.");
        const row = await db
          .prepare(`SELECT rowid AS __rowid, * FROM ${name} WHERE rowid=?`)
          .bind(rowid)
          .first();
        if (!row) fail("Строка уже удалена. Обновите таблицу.", 404);
        const hidden = (c) => c === "__rowid" || SECRET_COLUMNS.test(c) || (name === "rate_limits" && c === "key");
        const columns = Object.keys(row).filter((c) => !hidden(c));
        if (body.action === "get") {
          return reply({ values: Object.fromEntries(columns.map((c) => [c, row[c]])) });
        }
        if (body.action === "delete") {
          if ((name === "users" && row.id === current.id) || (name === "admins" && row.user_id === current.id))
            fail("Нельзя удалить свой аккаунт или свои права администратора.");
          await db.prepare(`DELETE FROM ${name} WHERE rowid=?`).bind(rowid).run();
          return reply({ ok: true });
        }
        if (body.action === "update") {
          const values = body.values && typeof body.values === "object" ? body.values : {};
          const keys = Object.keys(values);
          if (!keys.length) fail("Нет изменений.");
          const info = new Map(
            (await db.prepare(`PRAGMA table_info(${name})`).all()).results.map((c) => [c.name, c]),
          );
          const set = [],
            args = [];
          for (const key of keys) {
            if (!columns.includes(key) || ["id", "user_id"].includes(key))
              fail(`Поле «${key}» изменять нельзя.`);
            const meta = info.get(key);
            let value = values[key];
            if (/INT/i.test(meta.type)) {
              if (value === "" || value === null) {
                if (meta.notnull) fail(`Поле «${key}» не может быть пустым.`);
                value = null;
              } else if (!Number.isSafeInteger(Number(value))) fail(`Поле «${key}»: нужно целое число.`);
              else value = Number(value);
            } else {
              value = value === null ? null : String(value);
              if (value === null && meta.notnull) fail(`Поле «${key}» не может быть пустым.`);
              if (value !== null && ["details", "data"].includes(key)) {
                try {
                  JSON.parse(value);
                } catch {
                  fail(`Поле «${key}» должно содержать корректный JSON.`);
                }
              }
            }
            set.push(`${key}=?`);
            args.push(value);
          }
          try {
            await db.prepare(`UPDATE ${name} SET ${set.join(",")} WHERE rowid=?`).bind(...args, rowid).run();
          } catch (error) {
            fail("Не удалось сохранить: " + String(error.message).slice(0, 200));
          }
          return reply({ ok: true });
        }
        fail("Неизвестное действие.");
      }
      if (route === "/admin/sql" && method === "POST") {
        // SQL-консоль администратора: один запрос за раз. Чтение свободно, изменения только с подтверждением.
        const raw = typeof body.sql === "string" ? body.sql.trim().replace(/;+\s*$/, "") : "";
        if (!raw || raw.length > 2000) fail("Введите SQL-запрос (до 2000 символов).");
        if (/;|--|\/\*/.test(raw)) fail("Допускается один запрос без комментариев и точки с запятой внутри.");
        if (SECRET_COLUMNS.test(raw)) fail("Хеши паролей, кодов и сессий скрыты и недоступны из консоли.");
        const kind = raw.match(/^\s*(\w+)/)?.[1]?.toUpperCase();
        if (kind === "SELECT") {
          let results;
          try {
            ({ results } = await db.prepare(raw).all());
          } catch (error) {
            fail("Ошибка SQL: " + String(error.message).slice(0, 200));
          }
          const columns = results.length ? Object.keys(results[0]) : [];
          const rows = results.slice(0, 200).map((r) =>
            columns.map((c) => {
              const v = r[c];
              return typeof v === "string" && v.length > 160 ? v.slice(0, 160) + "…" : v;
            }),
          );
          return reply({ kind: "select", columns, rows, total: results.length });
        }
        const ident = "([A-Za-z_][A-Za-z0-9_]*)";
        const patterns = {
          INSERT: new RegExp(`^INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO\\s+${ident}\\b`, "i"),
          UPDATE: new RegExp(`^UPDATE\\s+${ident}\\b`, "i"),
          DELETE: new RegExp(`^DELETE\\s+FROM\\s+${ident}\\b`, "i"),
          CREATE: new RegExp(`^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${ident}\\b`, "i"),
          DROP: new RegExp(`^DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${ident}\\s*$`, "i"),
        };
        const match = patterns[kind]?.exec(raw);
        if (!match)
          fail("Разрешены запросы SELECT, INSERT, UPDATE, DELETE, CREATE TABLE и DROP TABLE.");
        const table = match[1].toLowerCase();
        if (body.confirm !== true) fail("Для изменения базы подтвердите действие.");
        if (kind === "DROP" && CORE_TABLES.has(table))
          fail("Таблицы сайта удалять нельзя: сайт перестанет работать. Можно удалить свои таблицы.");
        if (kind === "CREATE" && CORE_TABLES.has(table)) fail("Это имя занято таблицей сайта.");
        if (kind === "DELETE" && CORE_TABLES.has(table) && !CLEARABLE_TABLES.has(table) && !/\bWHERE\b/i.test(raw))
          fail("Удаление всех строк этой таблицы запрещено: добавьте условие WHERE.");
        let changes = 0;
        try {
          changes = (await db.prepare(raw).run()).meta.changes;
        } catch (error) {
          fail("Ошибка SQL: " + String(error.message).slice(0, 200));
        }
        return reply({ kind: "write", changes });
      }
      if (route === "/admin/products" && method === "GET") {
        const { results } = await db.prepare("SELECT * FROM products ORDER BY id DESC").all();
        return reply({ products: results.map(productFromRow) });
      }
      const match = route.match(/^\/admin\/products\/(\d+)$/);
      if (route === "/admin/products" && method === "POST") {
        const p = validateProduct(body);
        // Случайный 48-битный ID не переиспользует удалённые позиции корзины.
        const id = parseInt(hex(crypto.getRandomValues(new Uint8Array(6))), 16);
        await db
          .prepare("INSERT INTO products(id,brand,name,price,details) VALUES(?,?,?,?,?)")
          .bind(id, p.brand, p.name, p.price, JSON.stringify({ ...p, id }))
          .run();
        return reply({ product: { ...p, id } }, 201);
      }
      if (match && ["PUT", "DELETE"].includes(method)) {
        const id = Number(match[1]);
        if (!Number.isSafeInteger(id)) fail("Неверный ID товара.");
        if (method === "DELETE") {
          const result = await db.prepare("DELETE FROM products WHERE id=?").bind(id).run();
          if (!result.meta.changes) fail("Товар уже удалён.", 404);
          return reply({ ok: true });
        }
        if (!(await db.prepare("SELECT id FROM products WHERE id=?").bind(id).first()))
          fail("Товар уже удалён.", 404);
        const p = validateProduct(body);
        const result = await db
          .prepare("UPDATE products SET brand=?,name=?,price=?,details=? WHERE id=?")
          .bind(p.brand, p.name, p.price, JSON.stringify({ ...p, id }), id)
          .run();
        if (!result.meta.changes) fail("Товар уже удалён.", 404);
        return reply({ product: { ...p, id } });
      }
      fail("Действие не найдено.", 404);
    }
    if (method === "GET" && (route === "/products" || route.startsWith("/products/"))) {
      await seedProducts(db);
      if (route === "/products") {
        const { results } = await db.prepare("SELECT * FROM products ORDER BY id").all();
        return reply({ products: results.map(productFromRow) });
      }
      const value = route.slice("/products/".length);
      const id = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(id)) fail("Неверный ID товара.");
      const row = await db.prepare("SELECT * FROM products WHERE id=?").bind(id).first();
      if (!row) fail("Товар не найден.", 404);
      return reply({ product: productFromRow(row) });
    }
    if (route === "/me" && method === "GET")
      return reply({ user: current ? publicUser(current) : null });
    if (route === "/register" && method === "POST") {
      const address = email(body.email),
        name = text(body.name, 1, 60),
        pass = password(body.password, true);
      if (typeof body.confirmPassword !== "string" || pass !== body.confirmPassword)
        fail("Пароли не совпадают. Подтвердите пароль ещё раз.");
      if (!mailer) fail("Отправка писем не настроена на сервере.", 503);
      await throttle("register:" + clientIp, 20);
      const existing = await db
        .prepare("SELECT id,email_verified FROM users WHERE email=?")
        .bind(address)
        .first();
      // Неподтверждённую заявку можно перезаписать: владелец почты не блокируется чужой попыткой.
      if (existing?.email_verified) fail("Этот email уже зарегистрирован.", 409);
      const hash = await passwordHash(pass);
      if (existing)
        await db
          .prepare("UPDATE users SET name=?,password_hash=?,created_at=? WHERE id=?")
          .bind(name, hash, now, existing.id)
          .run();
      else
        await db
          .prepare(
            "INSERT INTO users(id,email,name,password_hash,recovery_hash,created_at,email_verified) VALUES(?,?,?,?,'',?,0)",
          )
          .bind(crypto.randomUUID(), address, name, hash, now)
          .run();
      await sendVerification(address);
      return reply({ needsVerification: true, email: address }, 201);
    }
    if (route === "/register/verify" && method === "POST") {
      const address = email(body.email);
      const code = text(body.code, 1, 20).replace(/\s+/g, "");
      await throttle("verify:" + address, 10);
      const wrong = "Неверный или просроченный код. Запросите новый.";
      const u = await db.prepare("SELECT * FROM users WHERE email=?").bind(address).first();
      const row = await db
        .prepare("SELECT code_hash,expires_at,attempts FROM email_verifications WHERE email=?")
        .bind(address)
        .first();
      if (!u || u.email_verified || !row || row.expires_at < now || row.attempts >= 5) fail(wrong);
      if (!equal(await digest("verify:" + address + ":" + code), row.code_hash)) {
        await db
          .prepare("UPDATE email_verifications SET attempts=attempts+1 WHERE email=?")
          .bind(address)
          .run();
        fail(wrong);
      }
      const used = await db
        .prepare("DELETE FROM email_verifications WHERE email=? AND code_hash=?")
        .bind(address, row.code_hash)
        .run();
      if (!used.meta.changes) fail(wrong);
      await db.prepare("UPDATE users SET email_verified=1 WHERE id=?").bind(u.id).run();
      await grantListedAdmin({ ...u, email_verified: 1 });
      await session(u);
      u.isAdmin = Boolean(
        await db.prepare("SELECT user_id FROM admins WHERE user_id=?").bind(u.id).first(),
      );
      return reply({ user: publicUser(u) });
    }
    if (route === "/register/resend" && method === "POST") {
      // Ответ одинаков для любого email.
      const address = email(body.email);
      if (!mailer) fail("Отправка писем не настроена на сервере.", 503);
      await throttle("verify-resend-ip:" + clientIp, 10);
      await throttle("verify-resend:" + address, 3);
      const u = await db
        .prepare("SELECT id FROM users WHERE email=? AND email_verified=0")
        .bind(address)
        .first();
      if (u) await sendVerification(address);
      return reply({ ok: true });
    }
    if (route === "/login" && method === "POST") {
      const address = email(body.email);
      const pass = password(body.password);
      await throttle("login:" + address);
      const u = await db.prepare("SELECT * FROM users WHERE email=?").bind(address).first();
      // Вычисление хеша выполняется и для неизвестного аккаунта.
      const valid = await verify(
        pass,
        u?.password_hash || "00000000000000000000000000000000:" + "0".repeat(64),
      );
      if (!u || !valid) fail("Неверный email или пароль.", 401);
      if (!u.email_verified)
        fail("Подтвердите почту: введите код из письма.", 403, {
          needsVerification: true,
          email: address,
        });
      await grantListedAdmin(u);
      await session(u);
      u.isAdmin = Boolean(
        await db.prepare("SELECT user_id FROM admins WHERE user_id=?").bind(u.id).first(),
      );
      return reply({ user: publicUser(u) });
    }
    if (route === "/logout" && method === "POST") {
      await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(tokenHash).run();
      cookie("", 0);
      return reply({ ok: true });
    }
    if (route === "/profile" && method === "PATCH") {
      const u = requireUser(),
        name = text(body.name, 1, 60);
      await db.prepare("UPDATE users SET name=? WHERE id=?").bind(name, u.id).run();
      return reply({ user: { ...publicUser(u), name } });
    }
    if (route === "/password" && method === "POST") {
      const u = requireUser();
      await throttle("password:" + u.id);
      if (!(await verify(text(body.currentPassword, 1, 100), u.password_hash)))
        fail("Текущий пароль указан неверно.");
      const next = password(body.password, true);
      const newHash = await passwordHash(next);
      const [updated] = await db.batch([
        db
          .prepare("UPDATE users SET password_hash=? WHERE id=? AND password_hash=?")
          .bind(newHash, u.id, u.password_hash),
        db
          .prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE id=? AND password_hash=?)")
          .bind(u.id, newHash),
      ]);
      if (!updated.meta.changes) fail("Пароль уже изменён. Войдите снова.", 401);
      await session({ ...u, password_hash: newHash });
      return reply({ ok: true });
    }
    if (route === "/password/forgot" && method === "POST") {
      // Ответ одинаков для любого email, чтобы нельзя было узнать, кто зарегистрирован.
      const address = email(body.email);
      if (!mailer) fail("Отправка писем не настроена на сервере.", 503);
      await throttle("forgot-ip:" + clientIp, 10);
      await throttle("forgot:" + address, 3);
      const u = await db
        .prepare("SELECT id FROM users WHERE email=? AND email_verified=1")
        .bind(address)
        .first();
      if (u) {
        const code = sixDigitCode();
        await db
          .prepare(
            "INSERT INTO password_resets(email,code_hash,expires_at,attempts) VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0",
          )
          .bind(address, await digest(address + ":" + code), now + RESET_MINUTES * 60000)
          .run();
        // Не ждём SMTP: время ответа не должно выдавать, существует ли аккаунт.
        mailer.send({ to: address, ...resetCodeMail(code, RESET_MINUTES) }).catch((error) => {
          console.error("Не удалось отправить письмо с кодом:", error.message);
        });
      }
      return reply({ ok: true });
    }
    if (route === "/password/reset" && method === "POST") {
      const address = email(body.email);
      const code = text(body.code, 1, 20).replace(/\s+/g, "");
      const pass = password(body.password, true);
      if (body.confirmPassword !== undefined && pass !== body.confirmPassword)
        fail("Пароли не совпадают.");
      await throttle("reset:" + address, 10);
      const wrong = "Неверный или просроченный код. Запросите новый.";
      const row = await db
        .prepare("SELECT code_hash,expires_at,attempts FROM password_resets WHERE email=?")
        .bind(address)
        .first();
      if (!row || row.expires_at < now || row.attempts >= 5) fail(wrong);
      if (!equal(await digest(address + ":" + code), row.code_hash)) {
        // Пятая неверная попытка сжигает код.
        await db
          .prepare("UPDATE password_resets SET attempts=attempts+1 WHERE email=?")
          .bind(address)
          .run();
        fail(wrong);
      }
      // Код одноразовый: пароль меняет только запрос, который успел его погасить.
      const used = await db
        .prepare("DELETE FROM password_resets WHERE email=? AND code_hash=?")
        .bind(address, row.code_hash)
        .run();
      if (!used.meta.changes) fail(wrong);
      const newHash = await passwordHash(pass);
      await db.batch([
        db.prepare("UPDATE users SET password_hash=? WHERE email=?").bind(newHash, address),
        db
          .prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email=?)")
          .bind(address),
      ]);
      cookie("", 0);
      return reply({ ok: true });
    }
    if (route === "/orders" && method === "GET") {
      const u = requireUser();
      const { results } = await db
        .prepare("SELECT details FROM orders WHERE user_id=? ORDER BY created_at DESC")
        .bind(u.id)
        .all();
      return reply({ orders: results.map((r) => JSON.parse(r.details)) });
    }
    const cancel = route.match(/^\/orders\/([A-Z0-9-]{3,40})\/cancel$/);
    if (cancel && method === "POST") {
      // Отменить можно только свой заказ и только пока он «Оформлен». Заказ остаётся в истории.
      const u = requireUser();
      const row = await db
        .prepare("SELECT details FROM orders WHERE id=? AND user_id=?")
        .bind(cancel[1], u.id)
        .first();
      if (!row) fail("Заказ не найден.", 404);
      const order = JSON.parse(row.details);
      if (order.status === "Отменён") fail("Заказ уже отменён.", 409);
      if (order.status && order.status !== "Оформлен" && order.status !== "Ожидает подтверждения")
        fail("Этот заказ уже нельзя отменить.", 409);
      order.status = "Отменён";
      order.cancelledAt = now;
      const result = await db
        .prepare("UPDATE orders SET details=? WHERE id=? AND user_id=?")
        .bind(JSON.stringify(order), cancel[1], u.id)
        .run();
      if (!result.meta.changes) fail("Заказ не найден.", 404);
      return reply({ order });
    }
    if (route === "/orders" && method === "POST") {
      // Заказ оформляет только вошедший пользователь; письмо уходит на подтверждённый email аккаунта.
      const buyer = requireUser();
      if (body.payment !== undefined && body.payment !== "cash")
        fail("Доступна только оплата при получении.");
      const method = body.delivery === undefined ? "courier" : body.delivery;
      if (!DELIVERY_METHODS.includes(method)) fail("Выберите способ получения.");
      const contact = {
        name: text(body.name, 1, 60),
        email: buyer.email,
        phone: kzPhone(body.phone),
        city: text(body.city, 1, 80),
        address: method === "pickup" ? "Самовывоз из пункта выдачи SoundCore" : text(body.address, 5, 200),
        deliveryMethod: method,
      };
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100)
        fail("Корзина пуста или содержит ошибку.");
      await seedProducts(db);
      const { results } = await db.prepare("SELECT id,name,price FROM products").all();
      const used = new Set();
      const items = body.items.map((i) => {
        const p = results.find((p) => p.id === i.id);
        if (!p || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 20 || used.has(i.id))
          fail("Проверьте товары в корзине.");
        used.add(i.id);
        return { ...p, qty: i.qty };
      });
      const sub = items.reduce((n, p) => n + p.price * p.qty, 0),
        off = body.coupon === "SOUND10" ? Math.round(sub * 0.1) : 0,
        delivery = method === "pickup" || sub >= 30000 ? 0 : 2000;
      const number = "SC-" + crypto.randomUUID().slice(0, 8).toUpperCase();
      const order = {
        ...contact,
        number,
        items,
        total: sub - off + delivery,
        sub,
        off,
        delivery,
        payment: "cash",
        date: new Date(now).toLocaleDateString("ru-RU"),
        status: "Оформлен",
      };
      await db
        .prepare("INSERT INTO orders(id,user_id,details,created_at) VALUES(?,?,?,?)")
        .bind(number, buyer.id, JSON.stringify(order), now)
        .run();
      // Письмо не задерживает ответ; сбой отправки не отменяет заказ.
      mailer?.send({ to: order.email, ...orderMail(order) }).catch((error) => {
        console.error("Не удалось отправить подтверждение заказа:", error.message);
      });
      return reply({ order }, 201);
    }
    if (route === "/support" && method === "POST") {
      await throttle("support:" + clientIp, 5);
      const address = email(body.email),
        message = text(body.message, 5, 500),
        name = body.name ? text(body.name, 1, 60) : "";
      if (/[<>]/.test(message + name)) fail("В сообщении нельзя использовать угловые скобки.");
      await db
        .prepare("INSERT INTO support_messages(id,user_id,name,email,message,created_at) VALUES(?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), current?.id || null, name, address, message, now)
        .run();
      return reply({ ok: true }, 201);
    }
    if (route === "/me/state" && method === "GET") {
      const u = requireUser();
      const row = await db.prepare("SELECT data FROM user_state WHERE user_id=?").bind(u.id).first();
      return reply({ state: row ? JSON.parse(row.data) : { cart: {}, favorites: [] } });
    }
    if (route === "/me/state" && method === "PUT") {
      const u = requireUser();
      const { cart, favorites } = body;
      const entries = cart && typeof cart === "object" && !Array.isArray(cart) ? Object.entries(cart) : null;
      if (
        !entries ||
        entries.length > 100 ||
        !entries.every(([id, qty]) => /^\d{1,15}$/.test(id) && Number.isInteger(qty) && qty >= 0 && qty <= 20) ||
        !Array.isArray(favorites) ||
        favorites.length > 200 ||
        !favorites.every((id) => Number.isSafeInteger(id) && id >= 0)
      )
        fail("Не удалось сохранить корзину и избранное.");
      const data = JSON.stringify({ cart: Object.fromEntries(entries), favorites: [...new Set(favorites)] });
      await db
        .prepare(
          "INSERT INTO user_state(user_id,data,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
        )
        .bind(u.id, data, now)
        .run();
      return reply({ ok: true });
    }
    fail("Страница API не найдена.", 404);
  } catch (error) {
    if (!error.status) console.error("API error", error.message);
    return reply(
      {
        error: error.status ? error.message : "Ошибка сервера. Повторите попытку позже.",
        ...(error.status ? error.extra : {}),
      },
      error.status || 500,
    );
  }
}
