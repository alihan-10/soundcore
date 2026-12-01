// Регрессия: после удаления ID массива перестают совпадать с ID товаров.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { initialProducts } from "../database/products.mjs";
function element() {
  return {
    innerHTML: "",
    textContent: "",
    style: {},
    classList: { add() {}, remove() {} },
    insertAdjacentHTML() {},
    addEventListener() {},
    scrollIntoView() {},
  };
}
test("Каталог и панель работают с разрывами ID и новым товаром", async () => {
  const nodes = Object.fromEntries(
    [
      "#searchBtn",
      "#accountBtn",
      "#cartBtn",
      "#modal",
      "#cartCount",
      "#products",
      "#featured",
      "#resultCount",
      "#empty",
      "#filters",
      "#brandLinks",
      "#adminContents",
      "#adminList",
      "#adminCount",
      "#adminEditor",
      "#toast",
    ].map((k) => [k, element()]),
  );
  const data = [
    initialProducts[3],
    { ...initialProducts[0], id: 999999999, name: "Новая модель", brand: "Новый бренд" },
  ];
  const storage = new Map([["sc_cart", JSON.stringify({ 999999999: 2, 0: 1 })]]);
  const context = {
    document: {
      querySelector: (s) => nodes[s] || null,
      addEventListener() {},
      body: { style: {} },
    },
    window: {},
    location: { search: "" },
    localStorage: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    },
    URLSearchParams,
    Intl,
    console,
    setTimeout,
    clearTimeout,
    fetch: async (url) => ({
      ok: url !== "/api/products/0",
      status: url === "/api/products/0" ? 404 : 200,
      json: async () =>
        url === "/api/products"
          ? { products: data }
          : url === "/api/admin/products"
            ? { products: data }
            : { user: { id: "u", name: "Админ", email: "admin@example.com", isAdmin: true } },
    }),
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), context);
  await context.window.soundcoreReady;
  assert.match(nodes["#products"].innerHTML, /Новая модель/);
  assert.match(nodes["#brandLinks"].innerHTML, /Новый бренд/);
  assert.equal(vm.runInContext("subtotal()", context), 139980);
  assert.equal(vm.runInContext("Object.keys(cart).length", context), 1);
  await vm.runInContext("detail(0)", context);
  assert.match(nodes["#toast"].textContent, /больше недоступен/);
  vm.runInContext(readFileSync(new URL("../public/admin.js", import.meta.url), "utf8"), context);
  await new Promise((r) => setImmediate(r));
  assert.match(nodes["#adminList"].innerHTML, /Новая модель/);
  vm.runInContext("adminEdit(adminProducts[1])", context);
  assert.match(nodes["#adminEditor"].innerHTML, /value="Новая модель"/);
  assert.match(nodes["#adminEditor"].innerHTML, /adminProductForm/);
  vm.runInContext("products=[]; cart={}; render()", context);
  assert.equal(nodes["#products"].innerHTML, "");
});
