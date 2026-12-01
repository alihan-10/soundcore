// Просмотр таблиц и безопасное изменение цены без редактирования JavaScript.
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
const file = fileURLToPath(new URL("../data/soundcore.sqlite", import.meta.url));
const db = new DatabaseSync(file);
try {
  if (process.argv[2] === "price") {
    const id = Number(process.argv[3]),
      price = Number(process.argv[4]);
    if (!Number.isInteger(id) || !Number.isInteger(price) || price < 0)
      throw new Error("Укажите id и целую цену: node scripts/database.mjs price 0 75000");
    const r = db.prepare("UPDATE products SET price=? WHERE id=?").run(price, id);
    if (!r.changes) throw new Error("Товар не найден");
    console.log("Цена сохранена. Обновите страницу каталога.");
  }
  console.table(db.prepare("SELECT id,brand,name,price FROM products ORDER BY id").all());
  for (const name of ["products", "users", "sessions", "orders"]) {
    console.log(name + ": " + db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get().count);
  }
} finally {
  db.close();
}
