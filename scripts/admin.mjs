// Управление доступом выполняется только на сервере владельцем файлов базы.
// node scripts/admin.mjs grant email@example.com
// node scripts/admin.mjs revoke email@example.com
import { openDatabase } from "../server.mjs";
const db = openDatabase();
try {
  const [action, address] = process.argv.slice(2);
  if (!["grant", "revoke", "list"].includes(action))
    throw new Error("Команды: grant email, revoke email, list");
  if (action === "list") {
    console.table(
      (
        await db
          .prepare(
            "SELECT users.email,users.name FROM admins JOIN users ON users.id=admins.user_id",
          )
          .all()
      ).results,
    );
  } else {
    if (!address) throw new Error("Укажите email аккаунта. Сначала зарегистрируйтесь на сайте.");
    const user = await db
      .prepare("SELECT id,email FROM users WHERE email=?")
      .bind(address.trim().toLowerCase())
      .first();
    if (!user) throw new Error("Аккаунт не найден. Сначала зарегистрируйтесь на сайте.");
    if (action === "grant")
      await db.prepare("INSERT OR IGNORE INTO admins(user_id) VALUES(?)").bind(user.id).run();
    else await db.prepare("DELETE FROM admins WHERE user_id=?").bind(user.id).run();
    console.log(action === "grant" ? "Доступ выдан. Обновите личный кабинет." : "Доступ отозван.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
