// Проверка SMTP: node scripts/check-mail.mjs you@example.com
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createMailer } from "../server/mail.mjs";
try {
  process.loadEnvFile(resolve(dirname(fileURLToPath(import.meta.url)), "../.env"));
} catch {}
const to = process.argv[2] || process.env.SMTP_USER;
if (!to) {
  console.log("Укажите адрес: node scripts/check-mail.mjs you@example.com");
  process.exit(1);
}
const mailer = createMailer();
if (!mailer.enabled) {
  console.log("SMTP не настроен: заполните SMTP_USER и SMTP_PASS в файле .env.");
  process.exit(1);
}
try {
  await mailer.verify();
  await mailer.send({
    to,
    subject: "Проверка почты SoundCore",
    text: "Если вы читаете это письмо, SMTP настроен правильно.",
  });
  console.log("Письмо отправлено на " + to);
} catch (error) {
  console.error("Не удалось отправить письмо:", error.code || "", error.message);
  if (error.code === "EAUTH")
    console.error(
      "Gmail отклонил вход: нужен «пароль приложения» (не обычный пароль) при включённой двухэтапной аутентификации.",
    );
  process.exit(1);
}
