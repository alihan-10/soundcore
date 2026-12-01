import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../server.mjs";
import { lastCode, makeMailer } from "./helpers.mjs";

test("Express: CORS, preflight и ответы API", async () => {
  const dir = mkdtempSync(join(tmpdir(), "soundcore-http-"));
  const { sent, mailer } = makeMailer();
  const { server, db } = await startServer({
    port: 0,
    databasePath: join(dir, "test.sqlite"),
    mailer,
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = "http://127.0.0.1:5173";
  const preflight = (origin, method = "POST", headers = "content-type") =>
    fetch(base + "/api/register", {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": method,
        "Access-Control-Request-Headers": headers,
      },
    });

  try {
    assert.equal((await fetch(base + "/")).status, 200);
    assert.equal((await fetch(base + "/data/soundcore.sqlite")).status, 404);
    const response = await preflight(origin);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
    assert.match(response.headers.get("access-control-allow-methods"), /DELETE/);
    assert.equal(response.headers.get("access-control-allow-headers"), "Content-Type");
    assert.match(response.headers.get("vary"), /Origin/);
    assert.equal((await preflight(origin, "TRACE")).status, 403);
    assert.equal((await preflight(origin, "POST", "x-private")).status, 403);

    const denied = await preflight("https://untrusted.example");
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.has("access-control-allow-origin"), false);
    assert.equal(
      (await fetch(base + "/api/products", { headers: { Origin: "null" } })).status,
      403,
    );
    const single = await fetch(base + "/api/products/0", { headers: { Origin: origin } });
    assert.equal(single.status, 200);
    assert.equal((await single.json()).product.id, 0);
    assert.equal(single.headers.get("access-control-allow-origin"), origin);
    const missing = await fetch(base + "/api/products/999", { headers: { Origin: origin } });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("access-control-allow-origin"), origin);
    assert.equal(
      (await fetch(base + "/api/products/0")).headers.has("access-control-allow-origin"),
      false,
    );

    const registration = await fetch(base + "/api/register", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "client@example.com",
        name: "Покупатель",
        password: "Client-pass-17",
        confirmPassword: "Client-pass-17",
      }),
    });
    assert.equal(registration.status, 201);
    assert.equal(registration.headers.get("access-control-allow-origin"), origin);
    assert.equal(registration.headers.has("set-cookie"), false);
    const verification = await fetch(base + "/api/register/verify", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "client@example.com", code: lastCode(sent) }),
    });
    assert.equal(verification.status, 200);
    const cookie = verification.headers.get("set-cookie").split(";")[0];
    const profile = await fetch(base + "/api/me", { headers: { Origin: origin, Cookie: cookie } });
    const { user } = await profile.json();
    assert.equal(user.email, "client@example.com");
    await db.prepare("INSERT INTO admins(user_id) VALUES(?)").bind(user.id).run();
    const deletion = await fetch(base + "/api/admin/products/0", {
      method: "DELETE",
      headers: { Origin: origin, Cookie: cookie },
    });
    assert.equal(deletion.status, 200);
    assert.equal((await fetch(base + "/api/products/0")).status, 404);
    const large = await fetch(base + "/api/register", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "x".repeat(850000) }),
    });
    assert.equal(large.status, 413);
    assert.equal(large.headers.get("access-control-allow-origin"), origin);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
