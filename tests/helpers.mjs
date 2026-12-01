// Общие помощники тестов: подставной отправитель писем и регистрация с подтверждением email.
export function makeMailer() {
  const sent = [];
  return { sent, mailer: { enabled: true, send: async (mail) => void sent.push(mail) } };
}
export const lastCode = (sent) => {
  for (let i = sent.length - 1; i >= 0; i--) {
    const match = sent[i].text.match(/\b(\d{6})\b/);
    if (match) return match[1];
  }
  throw new Error("В отправленных письмах нет кода");
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
// Регистрирует аккаунт и подтверждает почту; call должен сохранять cookie сеанса.
export async function signUp(call, sent, data) {
  const registered = await call("/register", { confirmPassword: data.password, ...data });
  if (registered.status !== 201) throw new Error("Регистрация не удалась: " + registered.error);
  await tick();
  return call("/register/verify", { email: data.email, code: lastCode(sent) });
}
