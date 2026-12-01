import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createMailer } from "../server/mail.mjs";

function gateway(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      handler(JSON.parse(body), res);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("почта через webhook: письмо уходит со секретом, ошибки пробрасываются", async () => {
  const got = [];
  const server = await gateway((data, res) => {
    got.push(data);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(data.secret === "s3" ? { ok: true } : { ok: false, error: "forbidden" }));
  });
  const url = `http://127.0.0.1:${server.address().port}/exec`;
  try {
    const good = createMailer({ MAIL_WEBHOOK_URL: url, MAIL_WEBHOOK_SECRET: "s3" });
    assert.equal(good.mode, "webhook");
    await good.send({ to: "a@b.kz", subject: "t", text: "x", html: "<b>x</b>" });
    assert.equal(got[0].to, "a@b.kz");
    const bad = createMailer({ MAIL_WEBHOOK_URL: url, MAIL_WEBHOOK_SECRET: "wrong" });
    await assert.rejects(bad.send({ to: "a@b.kz", subject: "t", text: "x" }), /forbidden/);
  } finally {
    server.close();
  }
});

test("без настроек почта работает в консольном режиме", () => {
  assert.equal(createMailer({}).enabled, false);
});

test("webhook: ответ через редирект 302 (так отвечает Google Apps Script) читается", async () => {
  const server = http.createServer(async (req, res) => {
    for await (const _ of req); // тело запроса не нужно
    if (req.method === "POST") {
      res.writeHead(302, { location: "/result" });
      return res.end();
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const mailer = createMailer({
      MAIL_WEBHOOK_URL: `http://127.0.0.1:${server.address().port}/exec`,
      MAIL_WEBHOOK_SECRET: "s",
    });
    await mailer.send({ to: "a@b.kz", subject: "t", text: "x" });
  } finally {
    server.close();
  }
});
