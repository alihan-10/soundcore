import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../server.mjs";
import { handleApi } from "../server/api.mjs";
import { makeMailer, signUp } from "./helpers.mjs";
test("Админ: права, CRUD, картинки, удаление, неизменность истории заказов", async () => {
  const dir = mkdtempSync(join(tmpdir(), "soundcore-admin-"));
  let db = openDatabase(join(dir, "test.sqlite"));
  let cookie = "";
  const { sent, mailer } = makeMailer();
  async function call(path, data, method = data === undefined ? "GET" : "POST", withCookie = cookie) {
    const response = await handleApi(
      new Request("http://localhost/api" + path, {
        method,
        headers: { "Content-Type": "application/json", cookie: withCookie },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      db,
      [],
      mailer,
    );
    if (response.headers.has("set-cookie"))
      cookie = response.headers.get("set-cookie").split(";")[0];
    return { status: response.status, ...(await response.json()) };
  }
  try {
    assert.equal((await call("/admin/products")).status, 401);
    const reg = await signUp(call, sent, {
      name: "Тест админ",
      email: "admin@example.com",
      password: "Test-admin-72",
      isAdmin: true,
      role: "admin",
    });
    const userId = reg.user.id;
    assert.equal((await call("/me")).user.isAdmin, false);
    assert.equal((await call("/admin/products")).status, 403);
    assert.equal((await call("/admin/db")).status, 403);
    const payload = {
      brand: "Test Brand",
      name: "Test Buds",
      price: 10000,
      old: 12000,
      new: true,
      sale: true,
      img: "airpods-4.jpg",
      color: "Белый",
      desc: "Беспроводные · TWS",
      highlight: "ANC · 40 ч",
      overview: "Описание модели",
      source: "https://example.com/buds",
      specs: [{ key: "Bluetooth", value: "5.4" }],
    };
    assert.equal((await call("/admin/products", payload)).status, 403);
    assert.equal((await call("/admin/products/0", {}, "DELETE")).status, 403);
    assert.equal((await call("/admin/products/0", payload, "PUT")).status, 403);
    await db.prepare("INSERT INTO admins(user_id) VALUES(?)").bind(userId).run();
    assert.equal((await call("/me")).user.isAdmin, true);
    assert.equal((await call("/admin/products")).products.length, 27);
    const view = await call("/admin/db");
    const users = view.tables.find((t) => t.name === "users");
    assert.equal(users.total, 1);
    assert.ok(users.columns.includes("email") && users.rows[0].includes("admin@example.com"));
    const dump = JSON.stringify(view);
    const stored = await db.prepare("SELECT password_hash AS h FROM users WHERE id=?").bind(userId).first();
    assert.ok(!dump.includes(stored.h), "хеш пароля не должен отдаваться");
    assert.notEqual((await call("/admin/db", {})).status, 200); // запись через этот адрес невозможна
    // Правка строк: поддержка, JSON-поля, защита своего аккаунта, секретные поля, товары.
    await db
      .prepare("INSERT INTO support_messages(id,user_id,name,email,message,created_at) VALUES('m1',NULL,'Аня','a@b.kz','Привет, магазин',1700000000000)")
      .run();
    const sm = (await call("/admin/db")).tables.find((t) => t.name === "support_messages");
    assert.equal(sm.ids.length, 1);
    const rid = sm.ids[0];
    assert.equal((await call("/admin/db/row", { table: "support_messages", rowid: rid, action: "get" })).values.message, "Привет, магазин");
    assert.equal((await call("/admin/db/row", { table: "support_messages", rowid: rid, action: "update", values: { message: "Изменено админом" } })).status, 200);
    assert.equal((await db.prepare("SELECT message FROM support_messages WHERE id='m1'").first()).message, "Изменено админом");
    assert.equal((await call("/admin/db/row", { table: "support_messages", rowid: rid, action: "update", values: { id: "x" } })).status, 400);
    assert.equal((await call("/admin/db/row", { table: "users", rowid: 1, action: "update", values: { password_hash: "x" } })).status, 400);
    assert.equal((await call("/admin/db/row", { table: "products", rowid: 1, action: "delete" })).status, 400);
    assert.equal((await call("/admin/db/row", { table: "nope", rowid: 1, action: "delete" })).status, 400);
    const ownRow = (await call("/admin/db")).tables.find((t) => t.name === "users").ids[0];
    assert.equal((await call("/admin/db/row", { table: "users", rowid: ownRow, action: "delete" })).status, 400);
    assert.equal((await call("/admin/db/row", { table: "support_messages", rowid: rid, action: "delete" })).status, 200);
    assert.equal((await call("/admin/db/row", { table: "support_messages", rowid: rid, action: "delete" })).status, 404);
    // SQL-консоль.
    const sql = (text, confirm) => call("/admin/sql", { sql: text, confirm });
    assert.equal((await sql("SELECT email FROM users")).rows[0][0], "admin@example.com");
    assert.equal((await sql("SELECT password_hash FROM users")).status, 400);
    assert.equal((await sql("SELECT 1; DROP TABLE users")).status, 400);
    assert.equal((await sql("CREATE TABLE demo (id INTEGER, note TEXT)")).status, 400); // без подтверждения
    assert.equal((await sql("CREATE TABLE demo (id INTEGER, note TEXT)", true)).status, 200);
    assert.equal((await sql("INSERT INTO demo VALUES (1,'a')", true)).changes, 1);
    assert.equal((await sql("SELECT * FROM demo")).total, 1);
    assert.equal((await sql("DROP TABLE users", true)).status, 400);
    assert.equal((await sql("DELETE FROM users", true)).status, 400);
    assert.equal((await sql("PRAGMA table_info(users)")).status, 400);
    assert.equal((await sql("DROP TABLE demo", true)).status, 200);
    assert.equal((await sql("SELECT * FROM demo")).status, 400); // таблицы больше нет
    let result = await call("/admin/products", payload);
    assert.equal(result.status, 201);
    const id = result.product.id;
    assert.ok(id > 27);
    assert.equal((await call("/products")).products.find((p) => p.id === id).name, "Test Buds");
    assert.equal((await call("/products/" + id)).product.name, "Test Buds");
    const sourceCookie = cookie;
    const order = await call("/orders", {
      name: "Тест",
      email: "admin@example.com",
      phone: "+77000000000",
      city: "Тест",
      address: "Тестовый адрес",
      payment: "cash",
      items: [{ id, qty: 2 }],
    });
    assert.equal(order.status, 201);
    assert.equal(order.order.total, 22000);
    result = await call(
      "/admin/products/" + id,
      { ...payload, name: "Updated Buds", price: 15000, old: 20000 },
      "PUT",
    );
    assert.equal(result.status, 200);
    assert.equal((await call("/products")).products.find((p) => p.id === id).price, 15000);
    assert.equal((await call("/products/" + id)).product.price, 15000);
    assert.equal(
      (await call("/admin/products/" + id, { ...payload, img: "javascript:alert(1)" }, "PUT"))
        .status,
      400,
    );
    assert.equal(
      (await call("/admin/products/" + id, { ...payload, name: "<script>x</script>" }, "PUT"))
        .status,
      400,
    );
    assert.equal(
      (
        await call(
          "/admin/products/" + id,
          {
            ...payload,
            specs: [
              { key: "A", value: "1" },
              { key: "A", value: "2" },
            ],
          },
          "PUT",
        )
      ).status,
      400,
    );
    assert.equal((await call("/admin/products/" + id, { ...payload, old: 10 }, "PUT")).status, 400);
    assert.equal(
      (
        await call(
          "/admin/products/" + id,
          { ...payload, img: "data:image/png;base64,aGVsbG8=" },
          "PUT",
        )
      ).status,
      200,
    );
    assert.equal((await call("/admin/products/" + id, undefined, "DELETE")).status, 200);
    assert.equal((await call("/products/" + id)).status, 404);
    assert.equal((await call("/admin/products/" + id, {}, "DELETE")).status, 404);
    assert.equal((await call("/orders")).orders[0].items[0].name, "Test Buds");
    assert.equal((await call("/orders")).orders[0].items[0].price, 10000);
    await db.prepare("DELETE FROM admins WHERE user_id=?").bind(userId).run();
    assert.equal((await call("/admin/products", undefined, "GET", sourceCookie)).status, 403);
    await db.prepare("INSERT INTO admins(user_id) VALUES(?)").bind(userId).run();
    const all = (await call("/products")).products;
    for (const p of all)
      assert.equal((await call("/admin/products/" + p.id, {}, "DELETE")).status, 200);
    assert.equal((await call("/products")).products.length, 0);
    db.close();
    db = openDatabase(join(dir, "test.sqlite"));
    assert.equal((await call("/products")).products.length, 0);
    const newItem = await call("/admin/products", payload);
    assert.equal(newItem.status, 201);
    assert.notEqual(newItem.product.id, id);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
