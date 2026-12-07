import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../server.mjs";
import { handleApi } from "../server/api.mjs";
import { createMailer } from "../server/mail.mjs";
import { lastCode, makeMailer, signUp } from "./helpers.mjs";

test("Каталог, аккаунты, смена имени/пароля и заказы", async () => {
  const dir = mkdtempSync(join(tmpdir(), "soundcore-test-"));
  const path = join(dir, "test.sqlite");
  let db = openDatabase(path);
  let cookie = "";
  const { sent: mainSent, mailer: mainMailer } = makeMailer();
  async function call(path, data, method = "POST", savedCookie = cookie) {
    const res = await handleApi(
      new Request("http://localhost:8000/api" + path, {
        method: data === undefined ? "GET" : method,
        headers: {
          "Content-Type": "application/json",
          cookie: savedCookie,
          Origin: "http://localhost:8000",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      db,
      [],
      mainMailer,
    );
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return { status: res.status, ...(await res.json()) };
  }
  try {
    let r = await call("/products");
    assert.equal(r.products.length, 27);
    assert.ok(r.products.every((p) => Object.keys(p.specs).length >= 8));
    assert.deepEqual((await call("/products/0")).product, r.products[0]);
    assert.equal((await call("/products/abc")).status, 400);
    assert.equal((await call("/products/-1")).status, 400);
    assert.equal((await call("/products/9007199254740992")).status, 400);
    assert.equal((await call("/products/999")).status, 404);
    const email = "test@example.com",
      password = "Test-password-73";
    for (const weak of ["Ab1", "password123", "PASSWORD123", "PasswordOnly", "Password 12"]) {
      assert.equal(
        (
          await call("/register", {
            email: "weak@example.com",
            name: "Тест",
            password: weak,
            confirmPassword: weak,
          })
        ).status,
        400,
      );
    }
    assert.equal(
      (await call("/register", { email, name: "Тест", password, confirmPassword: "Mismatch-123" }))
        .status,
      400,
    );
    assert.equal((await call("/register", { email, name: "Тест", password })).status, 400);
    r = await call("/register", { email, name: "Алихан", password, confirmPassword: password });
    assert.equal(r.status, 201);
    assert.equal(r.needsVerification, true);
    assert.equal(r.user, undefined, "до подтверждения почты сеанса нет");
    assert.equal(cookie, "");
    assert.equal((await call("/login", { email, password })).status, 403);
    assert.equal((await call("/register/verify", { email, code: "000000" })).status, 400);
    r = await call("/register/verify", { email, code: lastCode(mainSent) });
    assert.equal(r.status, 200);
    assert.equal(r.user.email, email);
    assert.equal((await call("/me")).user.email, email);
    const firstSession = cookie;
    assert.equal(
      (await call("/register", { email, name: "Другой", password, confirmPassword: password }))
        .status,
      409,
    );
    assert.equal((await call("/profile", { name: "Новое имя" }, "PATCH")).user.name, "Новое имя");
    assert.equal(
      (await call("/password", { currentPassword: "wrong-pass", password: "New-password-83" }))
        .status,
      400,
    );
    assert.equal(
      (await call("/password", { currentPassword: password, password: "New-password-83" })).status,
      200,
    );
    assert.equal((await call("/me", undefined, "GET", firstSession)).user, null);
    assert.equal((await call("/login", { email, password })).status, 401);
    assert.equal((await call("/login", { email, password: "New-password-83" })).status, 200);
    const orderData = {
      name: "Алихан",
      email,
      phone: "+77000000000",
      city: "Өскемен",
      address: "Тестовая улица, 1",
      payment: "cash",
      items: [{ id: 0, qty: 2 }],
      coupon: "SOUND10",
      total: 1,
    };
    r = await call("/orders", orderData);
    assert.equal(r.status, 201);
    assert.equal(r.order.total, 125982);
    const orderNumber = r.order.number;
    assert.equal((await call("/orders")).orders[0].number, orderNumber);
    assert.equal(
      (await call("/orders", { ...orderData, items: [{ id: 0, qty: -1 }] })).status,
      400,
    );
    assert.equal((await call("/orders", { ...orderData, payment: "card" })).status, 400);
    assert.equal(
      (await call("/orders", { ...orderData, items: [{ id: 99, qty: 1 }] })).status,
      400,
    );
    const signedInBeforeReset = cookie;
    await call("/logout", {});
    assert.equal((await call("/orders")).status, 401);
    assert.equal((await call("/profile", { name: "Взлом" }, "PATCH")).status, 401);
    assert.equal((await call("/login", { email, password: "New-password-83" })).status, 200);
    const otherSession = cookie;
    assert.equal((await call("/reset-password", { email })).status, 404);
    assert.equal((await call("/recovery-code", {})).status, 404);
    assert.equal(
      (await call("/password", { currentPassword: "New-password-83", password: "Reset-password-93" })).status,
      200,
    );
    assert.equal((await call("/me", undefined, "GET", otherSession)).user, null);
    assert.equal((await call("/me", undefined, "GET", signedInBeforeReset)).user, null);
    assert.equal((await call("/login", { email, password: "New-password-83" })).status, 401);
    assert.equal((await call("/login", { email, password: "Reset-password-93" })).status, 200);
    assert.equal((await call("/me")).user.name, "Новое имя");
    assert.equal((await call("/orders")).orders.length, 1);
    const other = await signUp(call, mainSent, {
      email: "other@example.com",
      name: "Другой",
      password,
    });
    assert.equal(other.status, 200);
    assert.deepEqual((await call("/orders")).orders, []);
    // Чужой заказ отменить нельзя; свой можно один раз, и он остаётся в истории со статусом «Отменён».
    assert.equal((await call(`/orders/${orderNumber}/cancel`, {})).status, 404);
    assert.equal((await call("/login", { email, password: "Reset-password-93" })).status, 200);
    r = await call(`/orders/${orderNumber}/cancel`, {});
    assert.equal(r.status, 200);
    assert.equal(r.order.status, "Отменён");
    assert.equal((await call(`/orders/${orderNumber}/cancel`, {})).status, 409);
    const history = (await call("/orders")).orders;
    assert.equal(history.length, 1);
    assert.equal(history[0].status, "Отменён");
    assert.equal((await call("/login", { email: "other@example.com", password })).status, 200);
    const denied = await handleApi(
      new Request("http://localhost:8000/api/profile", {
        method: "PATCH",
        headers: { Origin: "https://evil.example", "Content-Type": "application/json", cookie },
        body: JSON.stringify({ name: "Взлом" }),
      }),
      db,
    );
    assert.equal(denied.status, 403);
    db.close();
    db = openDatabase(path);
    assert.equal((await call("/products")).products.length, 27);
    assert.equal((await call("/me")).user.email, "other@example.com");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Заказ только для вошедших: телефон +7 KZ, доставка, поддержка и состояние аккаунта", async () => {
  const dir = mkdtempSync(join(tmpdir(), "soundcore-feat-"));
  const db = openDatabase(join(dir, "test.sqlite"));
  let cookie = "";
  const { sent: featSent, mailer: featMailer } = makeMailer();
  const call = async (path, data, method = "POST", ip = "10.0.0.1") => {
    const res = await handleApi(
      new Request("http://localhost:8000/api" + path, {
        method: data === undefined ? "GET" : method,
        headers: { "Content-Type": "application/json", cookie, "x-client-ip": ip },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      db,
      [],
      featMailer,
    );
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return { status: res.status, ...(await res.json()) };
  };
  try {
    const base = {
      name: "Гость",
      email: "guest@example.com",
      phone: "8 (707) 123-45-67",
      city: "Өскемен",
      address: "Тестовая улица, 1",
      items: [{ id: 0, qty: 1 }],
    };
    // Без входа заказ оформить нельзя.
    assert.equal((await call("/orders", base)).status, 401);
    const password = "Test-password-73";
    assert.equal(
      (await signUp(call, featSent, { email: "buyer@example.com", name: "Покупатель", password })).status,
      200,
    );
    for (const phone of ["+7 912 345-67-89", "12345", "+7 (707) 123-45", "+380501234567"])
      assert.equal((await call("/orders", { ...base, phone })).status, 400, phone);
    let r = await call("/orders", base);
    assert.equal(r.status, 201);
    assert.equal(r.order.phone, "+7 707 123-45-67");
    assert.equal(r.order.deliveryMethod, "courier");
    assert.equal(r.order.status, "Оформлен");
    const small = await call("/orders", { ...base, items: [{ id: 20, qty: 1 }] });
    assert.equal(small.status, 201);
    const pickup = await call("/orders", { ...base, delivery: "pickup", address: "", items: [{ id: 20, qty: 1 }] });
    assert.equal(pickup.status, 201);
    assert.equal(pickup.order.delivery, 0);
    assert.equal(pickup.order.total, pickup.order.sub);
    assert.equal((await call("/orders", { ...base, delivery: "drone" })).status, 400);
    assert.equal((await call("/orders", { ...base, payment: "card" })).status, 400);

    // Email заказа берётся из аккаунта, а не из формы; заказ принадлежит вошедшему.
    assert.equal(r.order.email, "buyer@example.com");
    assert.equal((await call("/orders")).orders.length, 3);
    assert.equal((await call("/orders/lookup", { number: r.order.number, email: base.email })).status, 404);

    // Поддержка.
    assert.equal((await call("/support", { email: "bad", message: "Привет, это тест" })).status, 400);
    assert.equal(
      (await call("/support", { name: "Алихан", email: "guest@example.com", message: "Привет, это тест" })).status,
      201,
    );
    const stored = await db.prepare("SELECT name,email,message FROM support_messages").first();
    assert.deepEqual({ ...stored }, { name: "Алихан", email: "guest@example.com", message: "Привет, это тест" });

    // Корзина и избранное привязаны к аккаунту.
    assert.deepEqual((await call("/me/state")).state, { cart: {}, favorites: [] });
    assert.equal((await call("/me/state", { cart: { 0: 3, 5: 0 }, favorites: [1, 1, 2] }, "PUT")).status, 200);
    assert.deepEqual((await call("/me/state")).state, { cart: { 0: 3, 5: 0 }, favorites: [1, 2] });
    assert.equal((await call("/me/state", { cart: { 0: 21 }, favorites: [] }, "PUT")).status, 400);
    assert.equal((await call("/me/state", { cart: { a: 1 }, favorites: [] }, "PUT")).status, 400);
    await call("/logout", {});
    assert.equal((await call("/me/state")).status, 401);

    // Лимиты считаются по IP: другой адрес не блокируется.
    for (let i = 0; i < 5; i++) await call("/support", { email: base.email, message: "Повтор " + i });
    assert.equal((await call("/support", { email: "guest@example.com", message: "Ещё одно" })).status, 429);
    assert.equal((await call("/support", { email: "guest@example.com", message: "Ещё одно" }, "POST", "10.0.0.2")).status, 201);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Почта: настройки SMTP, код восстановления пароля и подтверждение заказа", async () => {
  // Настройка: пробелы из пароля приложения Google убираются; без данных включается консольный режим.
  assert.equal(createMailer({}).enabled, false);
  const configured = createMailer({ SMTP_USER: "shop@example.com", SMTP_PASS: "abcd efgh ijkl mnop" });
  assert.equal(configured.enabled, true);
  assert.equal(configured.transport.options.auth.pass, "abcdefghijklmnop");
  assert.equal(configured.transport.options.host, "smtp.gmail.com");
  assert.equal(configured.transport.options.secure, true);
  configured.transport.close?.();

  const dir = mkdtempSync(join(tmpdir(), "soundcore-mail-"));
  const db = openDatabase(join(dir, "test.sqlite"));
  const sent = [];
  const mailer = { enabled: true, send: async (mail) => void sent.push(mail) };
  let cookie = "";
  const call = async (path, data, ip = "10.0.0.1", withMailer = mailer) => {
    const res = await handleApi(
      new Request("http://localhost:8000/api" + path, {
        method: data === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", cookie, "x-client-ip": ip },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      db,
      [],
      withMailer,
    );
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return { status: res.status, ...(await res.json()) };
  };
  const tick = () => new Promise((r) => setImmediate(r));
  try {
    const email = "mail@example.com",
      password = "Old-password-14";
    assert.equal((await signUp(call, sent, { email, name: "Почта", password })).status, 200);
    sent.length = 0;
    const session = cookie;

    // Письмо с подтверждением заказа.
    const order = await call("/orders", {
      name: "Почта", email, phone: "+7 707 123 45 67", city: "Өскемен", address: "Улица 1",
      items: [{ id: 0, qty: 1 }],
    });
    assert.equal(order.status, 201);
    await tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, email);
    assert.match(sent[0].subject, new RegExp(order.order.number));
    assert.match(sent[0].text, /Итого/);
    sent.length = 0;

    // Без настроенной почты восстановление недоступно.
    assert.equal((await call("/password/forgot", { email }, "10.0.0.9", null)).status, 503);

    // Неизвестный email: тот же ответ, письма нет.
    assert.equal((await call("/password/forgot", { email: "nobody@example.com" })).status, 200);
    await tick();
    assert.equal(sent.length, 0);

    // Известный email: приходит 6-значный код.
    assert.equal((await call("/password/forgot", { email })).status, 200);
    await tick();
    assert.equal(sent.length, 1);
    const code = sent[0].text.match(/\b(\d{6})\b/)[1];
    assert.match(sent[0].subject, new RegExp(code));
    const stored = await db.prepare("SELECT code_hash FROM password_resets WHERE email=?").bind(email).first();
    assert.ok(stored && !stored.code_hash.includes(code), "код хранится только в виде хеша");

    const reset = (extra) => call("/password/reset", { email, password: "New-password-83", confirmPassword: "New-password-83", ...extra });
    const wrong = code === "000000" ? "111111" : "000000";
    assert.equal((await reset({ code: wrong })).status, 400);
    assert.equal((await reset({ code, password: "weak", confirmPassword: "weak" })).status, 400);
    assert.equal((await reset({ code, confirmPassword: "Mismatch-1234" })).status, 400);
    assert.equal((await reset({ code })).status, 200);
    assert.equal((await call("/me", undefined, "10.0.0.1", mailer)).user, null, "старые сеансы завершены");
    assert.equal((await reset({ code })).status, 400, "код одноразовый");
    assert.equal((await call("/login", { email, password })).status, 401);
    assert.equal((await call("/login", { email, password: "New-password-83" })).status, 200);
    void session;

    // Пять неверных попыток сжигают код, даже если пятая — верный код после них.
    sent.length = 0;
    await call("/password/forgot", { email }, "10.0.0.3");
    await tick();
    const code2 = sent[0].text.match(/\b(\d{6})\b/)[1];
    const bad = code2 === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) assert.equal((await reset({ code: bad })).status, 400);
    assert.equal((await reset({ code: code2 })).status, 400);

    // Не более 3 запросов кода в 15 минут на один email.
    await call("/password/forgot", { email }, "10.0.0.4");
    assert.equal((await call("/password/forgot", { email }, "10.0.0.5")).status, 429);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Подтверждение почты: код, перезапись заявки, заказ на email аккаунта, старые аккаунты", async () => {
  const dir = mkdtempSync(join(tmpdir(), "soundcore-verify-"));
  const path = join(dir, "test.sqlite");
  let db = openDatabase(path);
  const { sent, mailer } = makeMailer();
  let cookie = "";
  const tick = () => new Promise((r) => setImmediate(r));
  const call = async (route, data, ip = "10.1.0.1", withMailer = mailer) => {
    const res = await handleApi(
      new Request("http://localhost:8000/api" + route, {
        method: data === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", cookie, "x-client-ip": ip },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      db,
      [],
      withMailer,
    );
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return { status: res.status, ...(await res.json()) };
  };
  try {
    const email = "verify@example.com";
    // Гостевых заказов нет: без входа оформить заказ нельзя.
    const guestOrder = {
      name: "Гость", email, phone: "+7 707 123 45 67", city: "Өскемен", address: "Улица 1",
      items: [{ id: 0, qty: 1 }],
    };
    assert.equal((await call("/orders", guestOrder)).status, 401);

    // Без настроенной почты регистрация невозможна.
    assert.equal(
      (await call("/register", { email, name: "А", password: "Pass-word-11", confirmPassword: "Pass-word-11" }, "10.1.0.9", null)).status,
      503,
    );
    // Чужая заявка с неизвестным паролем.
    let r = await call("/register", { email, name: "Злоумышленник", password: "Evil-pass-11", confirmPassword: "Evil-pass-11" });
    assert.equal(r.status, 201);
    assert.equal(r.needsVerification, true);
    await tick();
    const evilCode = lastCode(sent);
    // Владелец почты регистрируется сам: заявка перезаписывается, новый код заменяет старый.
    r = await call("/register", { email, name: "Владелец", password: "Real-pass-22", confirmPassword: "Real-pass-22" });
    assert.equal(r.status, 201);
    await tick();
    const realCode = lastCode(sent);
    assert.equal(sent.length, 2);
    assert.equal((await call("/login", { email, password: "Evil-pass-11" })).status, 401);
    // Пока почта не подтверждена: вход закрыт, восстановление пароля писем не шлёт.
    r = await call("/login", { email, password: "Real-pass-22" });
    assert.equal(r.status, 403);
    assert.equal(r.needsVerification, true);
    assert.equal(cookie, "");
    sent.length = 0;
    await call("/password/forgot", { email });
    await tick();
    assert.equal(sent.length, 0);
    // Повторная отправка кода; ответ одинаков для любого email.
    assert.equal((await call("/register/resend", { email: "nobody@example.com" })).status, 200);
    assert.equal((await call("/register/resend", { email })).status, 200);
    await tick();
    assert.equal(sent.length, 1);
    const resent = lastCode(sent);
    assert.notEqual(evilCode, "");
    // Старый код не подходит (кроме случайного совпадения), новый подходит.
    const bad = resent === "000000" ? "111111" : "000000";
    assert.equal((await call("/register/verify", { email, code: bad })).status, 400);
    r = await call("/register/verify", { email, code: resent });
    assert.equal(r.status, 200);
    assert.equal(r.user.name, "Владелец");
    assert.equal((await call("/me")).user.email, email);
    assert.equal((await call("/register/verify", { email, code: resent })).status, 400, "код одноразовый");
    // После подтверждения почты заказ оформляется, а подтверждение уходит на email аккаунта.
    sent.length = 0;
    const placed = await call("/orders", { ...guestOrder, email: "other-address@example.com" });
    assert.equal(placed.status, 201);
    assert.equal(placed.order.email, email);
    await tick();
    assert.equal(sent.at(-1).to, email);
    void realCode;
    // Подтверждённый email занят.
    assert.equal(
      (await call("/register", { email, name: "Ещё", password: "Real-pass-22", confirmPassword: "Real-pass-22" })).status,
      409,
    );

    // Пять неверных попыток сжигают код.
    const second = "second@example.com";
    await call("/register", { email: second, name: "Второй", password: "Real-pass-33", confirmPassword: "Real-pass-33" }, "10.1.0.2");
    await tick();
    const secondCode = lastCode(sent);
    const wrong = secondCode === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) assert.equal((await call("/register/verify", { email: second, code: wrong })).status, 400);
    assert.equal((await call("/register/verify", { email: second, code: secondCode })).status, 400);

    // Аккаунты, созданные до подтверждения почты, считаются подтверждёнными.
    await db.prepare("DROP TABLE IF EXISTS email_verifications").run();
    await db.prepare("ALTER TABLE users DROP COLUMN email_verified").run();
    db.close();
    db = openDatabase(path);
    cookie = "";
    assert.equal((await call("/login", { email, password: "Real-pass-22" })).status, 200);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ADMIN_EMAILS выдаёт права только подтверждённому аккаунту", async () => {
  const dir = mkdtempSync(join(tmpdir(), "soundcore-admins-"));
  const db = openDatabase(join(dir, "test.sqlite"));
  const { sent, mailer } = makeMailer();
  let cookie = "";
  const call = async (route, data) => {
    const res = await handleApi(
      new Request("http://localhost:8000/api" + route, {
        method: data === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", cookie, "x-client-ip": "10.2.0.1" },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      db,
      [],
      mailer,
    );
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return { status: res.status, ...(await res.json()) };
  };
  const previous = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = " Owner@Example.com , other@example.com ";
  try {
    const password = "Owner-pass-41";
    // Неподтверждённая заявка на адрес владельца прав не получает.
    await call("/register", { email: "owner@example.com", name: "Чужой", password, confirmPassword: password });
    assert.equal((await call("/login", { email: "owner@example.com", password })).status, 403);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM admins").first()).n, 0);
    // Настоящий владелец подтверждает почту и получает права.
    const verified = await signUp(call, sent, { email: "owner@example.com", name: "Владелец", password });
    assert.equal(verified.status, 200);
    assert.equal(verified.user.isAdmin, true);
    assert.equal((await call("/admin/products")).status, 200);
    // Другой адрес не из списка прав не получает.
    await call("/logout", {});
    const user = await signUp(call, sent, { email: "user@example.com", name: "Обычный", password });
    assert.equal(user.user.isAdmin, false);
    assert.equal((await call("/admin/products")).status, 403);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = previous;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
