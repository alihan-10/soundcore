/**
 * Почтовый шлюз SoundCore на Google Apps Script.
 * Принимает POST от сервера сайта по HTTPS и отправляет письмо с вашего Gmail.
 *
 * Установка: см. README, раздел «Почта через Google Apps Script».
 * 1) Замените значение SECRET на длинную случайную строку (то же значение положите в MAIL_WEBHOOK_SECRET).
 * 2) Развёртывание -> Новое развёртывание -> Веб-приложение:
 *    «Запуск от имени: Я», «Доступ: Все». Скопируйте URL (заканчивается на /exec).
 */
const SECRET = "ЗАМЕНИТЕ_НА_ДЛИННУЮ_СЛУЧАЙНУЮ_СТРОКУ";

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    if (!data.secret || data.secret !== SECRET) return reply({ ok: false, error: "forbidden" });
    const to = String(data.to || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return reply({ ok: false, error: "bad address" });
    MailApp.sendEmail({
      to: to,
      subject: String(data.subject || "SoundCore").slice(0, 200),
      body: String(data.text || ""),
      htmlBody: data.html ? String(data.html) : undefined,
      name: "SoundCore",
    });
    return reply({ ok: true });
  } catch (error) {
    return reply({ ok: false, error: String(error) });
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Запустите эту функцию один раз вручную: Google попросит разрешение на отправку почты.
function authorize() {
  MailApp.sendEmail(Session.getActiveUser().getEmail(), "SoundCore: проверка", "Шлюз работает.");
}
