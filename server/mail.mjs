// Отправка писем. Три режима (выбирается по переменным окружения / файлу .env):
//  1) MAIL_WEBHOOK_URL + MAIL_WEBHOOK_SECRET: письма уходят по HTTPS через Google Apps Script
//     (нужно на бесплатном Render, где SMTP-порты закрыты; см. mail/apps-script.gs);
//  2) SMTP_USER + SMTP_PASS: Nodemailer напрямую через Gmail SMTP (локально и на хостингах без блокировки);
//  3) ничего не задано: «консольный режим», письма печатаются в терминал сервера.
import nodemailer from "nodemailer";

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Возвращает { enabled, send({ to, subject, text, html }) }.
// Без SMTP_USER и SMTP_PASS работает «консольный режим»: письма печатаются в терминал сервера.
export function createMailer(env = process.env) {
  const webhook = (env.MAIL_WEBHOOK_URL || "").trim();
  const secret = (env.MAIL_WEBHOOK_SECRET || "").trim();
  if (webhook && secret) {
    return {
      enabled: true,
      mode: "webhook",
      async verify() {},
      async send({ to, subject, text, html }) {
        const response = await fetch(webhook, {
          method: "POST",
          headers: { "content-type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ secret, to, subject, text, html }),
          redirect: "follow",
          signal: AbortSignal.timeout(20000),
        });
        let data = null;
        try {
          data = await response.json();
        } catch {
          // ответ не JSON: скорее всего, Google вернул страницу ошибки доступа
        }
        if (!response.ok || !data?.ok) {
          throw new Error(
            `почтовый скрипт ответил ошибкой (${response.status}): ${data?.error || "проверьте развёртывание и MAIL_WEBHOOK_SECRET"}`,
          );
        }
      },
    };
  }
  const user = (env.SMTP_USER || "").trim();
  // Пароль приложения Google показывается группами «abcd efgh ijkl mnop»: пробелы не нужны.
  const pass = (env.SMTP_PASS || "").replace(/\s+/g, "");
  const from = env.MAIL_FROM || (user ? `SoundCore <${user}>` : "SoundCore <no-reply@localhost>");
  if (!user || !pass) {
    return {
      enabled: false,
      async verify() {},
      async send({ to, subject, text }) {
        console.log(`\n[почта: консольный режим] Кому: ${to}\nТема: ${subject}\n${text}\n`);
      },
    };
  }
  const port = Number(env.SMTP_PORT) || 465;
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return {
    enabled: true,
    mode: "smtp",
    transport,
    verify: () => transport.verify(),
    async send({ to, subject, text, html }) {
      await transport.sendMail({ from, to, subject, text, html });
    },
  };
}

const money = (n) => new Intl.NumberFormat("ru-KZ").format(n) + " ₸";

function layout(title, body) {
  return `<!doctype html><html lang="ru"><body style="margin:0;background:#f7f8f5;font-family:Arial,sans-serif;color:#202620">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<div style="font-size:26px;font-weight:700;letter-spacing:-1px">soundcore<sup style="font-size:12px">®</sup></div>
<div style="background:#fff;border:1px solid #e6e8e2;border-radius:14px;padding:28px;margin-top:20px">
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>${body}</div>
<p style="color:#7c817b;font-size:12px;margin-top:18px">Это автоматическое письмо SoundCore. Отвечать на него не нужно.</p>
</div></body></html>`;
}

export function resetCodeMail(code, minutes) {
  return {
    subject: `Код восстановления пароля: ${code}`,
    text:
      `Код для сброса пароля SoundCore: ${code}\n` +
      `Он действует ${minutes} минут и подходит один раз.\n` +
      "Если вы не запрашивали сброс, просто проигнорируйте письмо: пароль не изменится.",
    html: layout(
      "Восстановление пароля",
      `<p style="margin:0 0 14px">Введите этот код на сайте, чтобы задать новый пароль:</p>
<div style="font-size:34px;letter-spacing:8px;font-weight:700;background:#f3f5ee;border-radius:10px;padding:14px;text-align:center">${escapeHtml(code)}</div>
<p style="color:#7c817b;font-size:13px;margin:14px 0 0">Код действует ${minutes} минут и подходит один раз. Если вы не запрашивали сброс, просто проигнорируйте письмо: пароль не изменится.</p>`,
    ),
  };
}

export function verifyMail(code, minutes) {
  return {
    subject: `Код подтверждения почты: ${code}`,
    text:
      `Код подтверждения SoundCore: ${code}\n` +
      `Он действует ${minutes} минут и подходит один раз.\n` +
      "Если вы не регистрировались, просто проигнорируйте письмо.",
    html: layout(
      "Подтвердите почту",
      `<p style="margin:0 0 14px">Введите этот код на сайте, чтобы завершить регистрацию:</p>
<div style="font-size:34px;letter-spacing:8px;font-weight:700;background:#f3f5ee;border-radius:10px;padding:14px;text-align:center">${escapeHtml(code)}</div>
<p style="color:#7c817b;font-size:13px;margin:14px 0 0">Код действует ${minutes} минут и подходит один раз. Если вы не регистрировались, просто проигнорируйте письмо.</p>`,
    ),
  };
}

export function orderMail(order) {
  const lines = order.items.map((i) => `${i.name} × ${i.qty} — ${money(i.price * i.qty)}`);
  const pickup = order.deliveryMethod === "pickup";
  const delivery = pickup
    ? "Самовывоз из пункта выдачи SoundCore (адрес сообщим при подтверждении)"
    : `Доставка: ${order.city}, ${order.address}`;
  return {
    subject: `Заказ ${order.number} оформлен`,
    text:
      `Здравствуйте, ${order.name}!\nЗаказ ${order.number} оформлен.\n\n` +
      lines.join("\n") +
      `\n\nДоставка: ${order.delivery ? money(order.delivery) : "бесплатно"}` +
      (order.off ? `\nСкидка: −${money(order.off)}` : "") +
      `\nИтого: ${money(order.total)}\n${delivery}\nОплата при получении.\n\n` +
      "Номер заказа и email позволят найти заказ в личном кабинете на сайте.",
    html: layout(
      `Заказ ${order.number} оформлен`,
      `<p style="margin:0 0 12px">Здравствуйте, ${escapeHtml(order.name)}! Ваш заказ оформлен.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${order.items
        .map(
          (i) =>
            `<tr><td style="padding:6px 0">${escapeHtml(i.name)} × ${i.qty}</td><td style="text-align:right;padding:6px 0">${money(i.price * i.qty)}</td></tr>`,
        )
        .join("")}
<tr><td style="padding:6px 0;color:#7c817b">Доставка</td><td style="text-align:right;color:#7c817b">${order.delivery ? money(order.delivery) : "бесплатно"}</td></tr>
${order.off ? `<tr><td style="padding:6px 0;color:#7c817b">Скидка</td><td style="text-align:right;color:#7c817b">−${money(order.off)}</td></tr>` : ""}
<tr><td style="padding:10px 0;font-weight:700;border-top:1px solid #e6e8e2">Итого</td><td style="text-align:right;font-weight:700;border-top:1px solid #e6e8e2">${money(order.total)}</td></tr></table>
<p style="font-size:14px;margin:14px 0 0">${escapeHtml(delivery)}<br>Оплата при получении.</p>
<p style="color:#7c817b;font-size:13px;margin:14px 0 0">Номер заказа и email позволят найти заказ в личном кабинете на сайте.</p>`,
    ),
  };
}
