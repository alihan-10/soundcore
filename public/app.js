"use strict";

// Шаблоны разметки: сохраняют подстановки и форматируются как HTML.
function html(parts, ...values) {
  return parts.reduce(
    (result, part, index) => result + part + (index < values.length ? values[index] : ""),
    "",
  );
}

const $ = (s, r = document) => r.querySelector(s),
  money = (n) => new Intl.NumberFormat("ru-KZ").format(n) + " ₸",
  esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
let products = [];
const productById = (id) => products.find((p) => p.id === Number(id));
const productImage = (p) => (/^(https:\/\/|data:image\/)/.test(p.img) ? p.img : "assets/" + p.img);

// Индикатор запросов: тонкая полоса сверху появляется, если ответ идёт дольше 200 мс.
let pendingRequests = 0,
  busyTimer = 0;
function trackRequest(delta) {
  pendingRequests += delta;
  clearTimeout(busyTimer);
  if (pendingRequests > 0)
    busyTimer = setTimeout(() => document.body.classList?.add("is-busy"), 200);
  else document.body.classList?.remove("is-busy");
}
async function api(path, data, method = "POST") {
  trackRequest(1);
  try {
    let response;
    try {
      response = await fetch("/api" + path, {
        method: data === undefined ? "GET" : method,
        credentials: "same-origin",
        headers: data === undefined ? {} : { "Content-Type": "application/json" },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
    } catch {
      // fetch отклоняется только при сбое сети (нет интернета, сервер недоступен).
      throw Object.assign(new Error("Нет связи с сервером. Проверьте интернет и повторите попытку."), {
        status: 0,
      });
    }
    // Сервер на бесплатном хостинге может ответить HTML-страницей ошибки вместо JSON.
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(
        new Error(
          result.error ||
            (response.status >= 500
              ? "Сервер временно недоступен. Повторите попытку через минуту."
              : "Не удалось выполнить запрос."),
        ),
        { status: response.status, data: result },
      );
    return result;
  } finally {
    trackRequest(-1);
  }
}
// Спиннер на кнопке отправки, пока идёт запрос.
function setLoading(button, on) {
  button.disabled = on;
  button.classList?.toggle("is-loading", on);
}
// Пока данные загружаются, на месте списков показывается спиннер.
const LOADER =
  '<div class="loader" role="status"><span class="spinner" aria-hidden="true"></span>Загрузка…</div>';
for (const selector of ["#products", "#featured", "#cartContents", "#accountContents", "#checkoutContents"]) {
  const target = $(selector);
  if (target && !target.innerHTML.trim()) target.innerHTML = LOADER;
}
function read(k, f) {
  try {
    return JSON.parse(localStorage.getItem("sc_" + k)) ?? f;
  } catch {
    return f;
  }
}
function write(k, v) {
  localStorage.setItem("sc_" + k, JSON.stringify(v));
}
let cart = read("cart", {}),
  favorites = read("favorites", []),
  user = null,
  filter = new URLSearchParams(location.search).get("filter") || "all",
  brand = new URLSearchParams(location.search).get("brand") || "all",
  type = new URLSearchParams(location.search).get("type") || "all",
  query = "",
  sort = "popular",
  discount = read("discount", false),
  authMode = "login",
  deliveryMethod = "courier",
  syncTimer = 0,
  heroIndex = 0;
const icons = {
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
  account: '<circle cx="12" cy="7" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3"/>',
  cart: '<path d="M5 7h15l-2 11H7L4 3H1"/><circle cx="8" cy="22" r="1"/><circle cx="18" cy="22" r="1"/>',
};
Object.entries(icons).forEach(([k, v]) =>
  $("#" + k + "Btn").insertAdjacentHTML(
    "afterbegin",
    '<svg viewBox="0 0 24 26" aria-hidden="true">' + v + "</svg>",
  ),
);
// Тип наушников берём из характеристик модели («Конструкция»), затем из описания.
const HEADPHONE_TYPES = ["Внутриканальные", "Вкладыши", "Полноразмерные"];
function headphoneType(p) {
  const key = Object.keys(p.specs || {}).find((k) => /конструкц|тип наушников/i.test(k));
  for (const source of [key ? p.specs[key] : "", p.desc || ""]) {
    const text = String(source).toLowerCase();
    if (/полноразмер|накладн/.test(text)) return "Полноразмерные";
    if (/внутриканал/.test(text)) return "Внутриканальные";
    if (/вкладыш/.test(text)) return "Вкладыши";
  }
  return "";
}
function discountPercent(p) {
  return p.old > p.price ? Math.round((1 - p.price / p.old) * 100) : 0;
}
const COLLECTIONS = ["all", "new", "sale", "favorites"];
function syncUrl() {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("filter", filter);
  if (brand !== "all") params.set("brand", brand);
  if (type !== "all") params.set("type", type);
  const queryString = params.toString();
  history.replaceState(null, "", "catalog.html" + (queryString ? "?" + queryString : ""));
}
function selectFilter(id, label, value, options) {
  return html`
    <label class="select-filter">
      <span>${label}</span>
      <select id="${id}" data-filter-select="${id === "brandFilter" ? "brand" : "type"}">
        <option value="all">${id === "brandFilter" ? "Все бренды" : "Все типы"}</option>
        ${options
          .map(
            (o) => html`
              <option value="${esc(o)}" ${value === o ? "selected" : ""}>${esc(o)}</option>
            `,
          )
          .join("")}
      </select>
    </label>
  `;
}
function cartControl(p) {
  const n = cart[p.id] || 0;
  if (!n)
    return html`
      <button
        type="button"
        class="add-btn"
        data-action="add"
        data-id="${p.id}"
        aria-label="Добавить ${esc(p.name)} в корзину"
      >
        +
      </button>
    `;
  return html`
    <div class="card-qty" role="group" aria-label="Количество ${esc(p.name)} в корзине">
      <button
        type="button"
        data-action="card-qty"
        data-id="${p.id}"
        data-delta="-1"
        aria-label="Убавить количество ${esc(p.name)}"
      >
        −
      </button>
      <span>${n}</span>
      <button
        type="button"
        data-action="card-qty"
        data-id="${p.id}"
        data-delta="1"
        aria-label="Добавить ещё ${esc(p.name)}"
        ${n >= 20 ? 'disabled title="Максимум 20 шт."' : ""}
      >
        +
      </button>
    </div>
  `;
}
function card(p) {
  return html`
    <article class="product">
      <div class="product-art">
        <button
          type="button"
          class="image-btn"
          data-action="product"
          data-id="${p.id}"
          aria-label="Подробнее: ${esc(p.name)}"
        >
          <img src="${esc(productImage(p))}" alt="${esc(p.name)}" loading="lazy" />
        </button>
        ${p.sale
          ? `<span class="badge sale">${discountPercent(p) ? "−" + discountPercent(p) + "%" : "СКИДКА"}</span>`
          : p.new
            ? '<span class="badge">НОВИНКА</span>'
            : ""}
        <button
          type="button"
          class="heart ${favorites.includes(p.id) ? "active" : ""}"
          data-action="favorite"
          data-id="${p.id}"
          aria-label="${favorites.includes(p.id) ? "Убрать из" : "Добавить в"} избранное"
        >
          ${favorites.includes(p.id) ? "♥" : "♡"}
        </button>
      </div>
      <div class="product-info">
        <span class="product-brand">${esc(p.brand)}</span>
        <button type="button" class="product-name" data-action="product" data-id="${p.id}">
          ${esc(p.name.replace(p.brand + " ", ""))}
        </button>
        <div class="product-desc">${esc(p.desc)}</div>
        <div class="card-highlights">${esc(p.highlight)}</div>
        <div class="price-row">
          <div>
            <span class="price">${money(p.price)}</span>
            ${p.sale
              ? html`
                  <span class="old-price">${money(p.old)}</span>
                `
              : ""}
          </div>
          ${cartControl(p)}
        </div>
      </div>
    </article>
  `;
}
function render() {
  let list = products.filter(
    (p) =>
      (filter === "all" ||
        (filter === "new" && p.new) ||
        (filter === "sale" && p.sale) ||
        (filter === "favorites" && favorites.includes(p.id))) &&
      (brand === "all" || p.brand === brand) &&
      (type === "all" || headphoneType(p) === type) &&
      query
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((word) => `${p.brand} ${p.name} ${headphoneType(p)}`.toLowerCase().includes(word)),
  );
  if (sort === "price") list.sort((a, b) => a.price - b.price);
  if (sort === "expensive") list.sort((a, b) => b.price - a.price);
  if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
  if ($("#products")) $("#products").innerHTML = list.map(card).join("");
  if ($("#featured")) $("#featured").innerHTML = products.slice(0, 4).map(card).join("");
  if ($("#resultCount"))
    $("#resultCount").textContent =
      `${list.length} из ${products.length} моделей${filter === "favorites" ? " · Избранное" : ""}`;
  if ($("#empty")) $("#empty").hidden = !!list.length;
  if ($("#filters")) {
    const brands = [...new Set(products.map((p) => p.brand))],
      present = new Set(products.map(headphoneType)),
      types = HEADPHONE_TYPES.filter((t) => present.has(t));
    $("#filters").innerHTML = html`
      <div class="filter-selects">
        ${selectFilter("brandFilter", "Бренд", brand, brands)}
        ${selectFilter("typeFilter", "Тип наушников", type, types)}
      </div>
      <div class="chips">
        ${["all", "sale", "new"]
          .map(
            (b) => html`
              <button
                type="button"
                class="chip ${filter === b ? "active" : ""}"
                data-action="filter"
                data-filter="${b}"
              >
                ${{ all: "Все наушники", sale: "Скидки", new: "Новинки" }[b]}
              </button>
            `,
          )
          .join("")}
      </div>
    `;
  }
  if ($("#brandLinks"))
    $("#brandLinks").innerHTML = [...new Set(products.map((p) => p.brand))]
      .map(
        (brand) => html`
          <a href="catalog.html?filter=${encodeURIComponent(brand)}">
            ${brand === "Apple" ? "● Apple" : brand === "OnePlus" ? "⊞ OnePlus" : brand}
          </a>
        `,
      )
      .join("");

  $("#cartCount").textContent = Object.values(cart).reduce((a, b) => a + b, 0);
}
const modal = $("#modal");
let lastFocus;
function open(title, html) {
  modal.classList.remove("product-modal");
  lastFocus = document.activeElement;
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = html;
  if (!modal.open) modal.showModal();
  document.body.style.overflow = "hidden";
  setTimeout(() => $("#modalBody input")?.focus(), 80);
}
function close() {
  modal.close();
  document.body.style.overflow = "";
  lastFocus?.focus();
}
modal.addEventListener("close", () => {
  if (modal.open) return;
  document.body.style.overflow = "";
  $("#modalBody").replaceChildren();
});
modal.addEventListener("click", (e) => {
  if (e.target === modal) {
    let r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      close();
  }
});
let toastTimer;
function toast(t) {
  $("#toast").textContent = t;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 2800);
}
function saveCart() {
  write("cart", cart);
  render();
  pushState();
}
// Для вошедшего пользователя корзина и избранное дублируются на сервере.
function pushState() {
  if (!user) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flushState, 400);
}
async function flushState() {
  clearTimeout(syncTimer);
  syncTimer = 0;
  if (user) await api("/me/state", { cart, favorites }, "PUT").catch(() => {});
}
async function loadAccountState(merge) {
  try {
    const { state } = await api("/me/state");
    if (!state) return;
    const known = (id) => products.some((p) => p.id === Number(id));
    const saved = Object.fromEntries(
      Object.entries(state.cart || {}).filter(
        ([id, qty]) => known(id) && Number.isInteger(qty) && qty >= 0 && qty <= 20,
      ),
    );
    const savedFavorites = (state.favorites || []).filter(known);
    if (merge) {
      // После входа объединяем то, что набрано гостем, с сохранённым в аккаунте.
      for (const [id, qty] of Object.entries(cart)) saved[id] = Math.max(saved[id] || 0, qty);
      favorites = [...new Set([...savedFavorites, ...favorites])];
    } else favorites = savedFavorites;
    cart = saved;
    write("cart", cart);
    write("favorites", favorites);
    if (merge) pushState();
    render();
    renderCartPage();
  } catch (error) {
    console.error("Не удалось загрузить корзину аккаунта:", error);
  }
}
window.addEventListener?.("pagehide", () => {
  if (user && syncTimer)
    fetch("/api/me/state", {
      method: "PUT",
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cart, favorites }),
    }).catch(() => {});
});
function add(id, qty = 1) {
  if (!productById(id)) return toast("Товар больше недоступен. Обновите каталог.");
  const before = cart[id] || 0;
  if (before >= 20) return toast("В корзине уже максимум — 20 шт. одной модели.");
  cart[id] = Math.min(before + qty, 20);
  saveCart();
  if (before + qty > 20) toast("Добавлено до максимума: в корзине 20 шт. этой модели.");
  else toast(qty > 1 ? `Добавлено в корзину: ${qty} шт.` : "Добавлено в корзину");
}
function subtotal() {
  return Object.entries(cart).reduce((s, [id, n]) => s + productById(id).price * n, 0);
}
function totals() {
  let sub = subtotal(),
    off = discount ? Math.round(sub * 0.1) : 0,
    delivery = deliveryMethod === "pickup" || sub >= 30000 ? 0 : 2000;
  return { sub, off, delivery, total: sub - off + delivery };
}
function cartView() {
  if (!$("#cartContents")) {
    location.href = "cart.html";
    return;
  }
  renderCartPage();
}
function cartRows() {
  return Object.entries(cart)
    .map(([id, n]) => {
      let p = productById(id);
      return html`
        <article class="cart-item ${n === 0 ? "is-zero" : ""}">
          <button type="button" data-action="product" data-id="${id}" class="cart-photo">
            <img src="${esc(productImage(p))}" alt="${esc(p.name)}" />
          </button>
          <div>
            <span class="product-brand">${esc(p.brand)}</span>
            <button type="button" class="product-name" data-action="product" data-id="${id}">
              ${esc(p.name.replace(p.brand + " ", ""))}
            </button>
            <small>${esc(p.color)}</small>
            <div class="qty">
              <button
                type="button"
                data-action="qty"
                data-id="${id}"
                data-delta="-1"
                aria-label="Уменьшить количество ${esc(p.name)}"
                ${n <= 0 ? "disabled" : ""}
              >
                −
              </button>
              <span>${n}</span>
              <button
                type="button"
                data-action="qty"
                data-id="${id}"
                data-delta="1"
                aria-label="Увеличить количество ${esc(p.name)}"
                ${n >= 20 ? 'disabled title="Максимум 20 шт."' : ""}
              >
                +
              </button>
            </div>
          </div>
          <div class="cart-line-price">
            <strong>${money(p.price * n)}</strong>
            <small>${money(p.price)} / шт.</small>
            <button type="button" class="remove" data-action="remove" data-id="${id}">
              Удалить
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}
function summaryHtml(coupon = true) {
  let t = totals();
  return html`
    <div class="order-summary">
      <h2>Ваш заказ</h2>
      <div class="summary">
        <span>Товары</span>
        <span>${money(t.sub)}</span>
      </div>
      ${t.off
        ? html`
            <div class="summary savings">
              <span>Промокод −10%</span>
              <span>−${money(t.off)}</span>
            </div>
          `
        : ""}
      <div class="summary">
        <span>Доставка</span>
        <span>${t.delivery ? money(t.delivery) : "Бесплатно"}</span>
      </div>
      ${coupon
        ? html`
            <form class="promo-code" id="coupon">
              <input
                type="text"
                placeholder="Промокод"
                aria-label="Промокод"
                ${discount ? 'value="SOUND10" disabled' : ""}
              />
              <button type="submit" ${discount ? "disabled" : ""}>
                ${discount ? "Применён" : "Применить"}
              </button>
            </form>
          `
        : ""}
      <div class="summary total">
        <span>Итого</span>
        <span>${money(t.total)}</span>
      </div>
      ${coupon
        ? html`
            <button
              type="button"
              class="button dark wide"
              data-action="checkout"
              ${t.sub ? "" : "disabled"}
            >
              ${user ? "Перейти к оформлению ↗" : "Войти и оформить заказ ↗"}
            </button>
            ${t.sub
              ? ""
              : '<p class="note zero-note">Укажите количество хотя бы у одного товара или удалите ненужные позиции.</p>'}
            <a class="continue-shopping" href="catalog.html">Вернуться в каталог</a>
          `
        : ""}
      <div class="summary-service">
        <span>↗ Доставка по Казахстану</span>
        <span>◇ Все товары в одном заказе</span>
        <span>⌁ Удобный выбор оплаты</span>
      </div>
    </div>
  `;
}
function renderCartPage() {
  if (!$("#cartContents")) return;
  $("#cartPageCount").textContent = Object.values(cart).reduce((a, b) => a + b, 0);
  $("#cartContents").innerHTML = Object.keys(cart).length
    ? html`
        <div class="cart-layout">
          <div class="cart-list">${cartRows()}</div>
          <aside>${summaryHtml()}</aside>
        </div>
      `
    : html`
        <div class="empty-cart">
          <div class="success-mark">♧</div>
          <h2>Корзина пока пуста</h2>
          <p>Найдите наушники, с которыми захочется слушать больше.</p>
          <a class="button dark" href="catalog.html">Перейти в каталог ↗</a>
        </div>
      `;
}
async function detail(id) {
  let p;
  try {
    ({ product: p } = await api("/products/" + id));
  } catch (error) {
    toast(error.status === 404 ? "Товар больше недоступен. Обновите каталог." : "Не удалось загрузить товар.");
    return;
  }
  open(
    p.name,
    html`
      <div class="detail-layout">
        <img class="detail-img" src="${esc(productImage(p))}" alt="${esc(p.name)}" />
        <div>
          <div class="product-brand">${esc(p.brand)}</div>
          <h3 class="detail-model">${esc(p.name)}</h3>
          <p class="detail-text">${esc(p.overview)}</p>
          <div class="detail-tags">
            <span>${esc(p.desc)}</span>
            <span>${esc(p.color)}</span>
          </div>
          <div class="detail-price">
            ${money(p.price)}${p.sale
              ? html`
                  <small>${money(p.old)}</small>
                `
              : ""}
          </div>
          <div class="detail-buy">
            <div class="qty detail-qty" role="group" aria-label="Количество">
              <button type="button" data-action="detail-qty" data-delta="-1" aria-label="Уменьшить" disabled>
                −
              </button>
              <span id="detailQty">1</span>
              <button type="button" data-action="detail-qty" data-delta="1" aria-label="Увеличить">
                +
              </button>
            </div>
            <button
              type="button"
              class="button dark"
              data-action="add-detail"
              data-id="${id}"
              id="detailAdd"
            >
              Добавить в корзину +
            </button>
          </div>
          <a class="detail-cart-link" href="cart.html">Перейти в корзину ↗</a>
        </div>
      </div>
      <section class="spec-section">
        <h3>Характеристики</h3>
        <dl class="spec-list">
          ${Object.entries(p.specs)
            .map(
              ([k, v]) => html`
                <div>
                  <dt>${esc(k)}</dt>
                  <dd>${esc(v)}</dd>
                </div>
              `,
            )
            .join("")}
        </dl>
        <p class="spec-note">
          Автономность и глубина ANC указаны по данным производителя. Результаты зависят от
          громкости, кодека, настроек и условий использования. Некоторые функции требуют
          совместимого устройства и актуальной прошивки.
        </p>
        <a
          class="manufacturer-link"
          ${p.source ? "" : "hidden"}
          href="${esc(p.source || "#")}"
          target="_blank"
          rel="noopener noreferrer"
        >
          Характеристики на сайте производителя ↗
        </a>
      </section>
    `,
  );
  modal.classList.add("product-modal");
}
function showAccountContent(title, markup) {
  const contents = $("#accountContents");
  if (contents) {
    contents.innerHTML = markup;
  } else {
    location.href = "account.html";
  }
}
function auth(mode = "login") {
  authMode = mode;
  showAccountContent(
    "Личный кабинет",
    html`
      <div class="account-auth">
        <h2>Рады вас видеть</h2>
        <p class="note">
          ${new URLSearchParams(location.search).get("next") === "checkout"
            ? "Чтобы оформить заказ, войдите или создайте аккаунт. Корзина сохранится."
            : "Войдите, чтобы видеть свои заказы и сохранённые товары."}
        </p>
        <div class="tabs">
          <button type="button" data-action="login-tab" class="${mode === "login" ? "active" : ""}">
            Войти
          </button>
          <button
            type="button"
            data-action="register-tab"
            class="${mode === "register" ? "active" : ""}"
          >
            Создать аккаунт
          </button>
        </div>
        <form id="auth" class="form-grid">
          ${mode === "register"
            ? html`
                <label>
                  Имя
                  <input
                    type="text"
                    name="name"
                    required
                    maxlength="60"
                    autocomplete="given-name"
                    placeholder="Как к тебе обращаться?"
                  />
                </label>
              `
            : ""}
          <label>
            Email
            <input
              name="email"
              type="email"
              required
              autocomplete="email"
              placeholder="you@example.com"
            />
          </label>
          <label>
            Пароль
            <input
              name="password"
              type="password"
              required
              minlength="8"
              maxlength="100"
              autocomplete="${mode === "login" ? "current-password" : "new-password"}"
              placeholder="Не менее 8 символов"
            />
          </label>
          ${mode === "register"
            ? html`
                <p class="note" id="passwordRules">
                  От 8 до 100 символов: заглавная и строчная латинские буквы, минимум одна цифра,
                  без пробелов. Спецсимволы можно использовать.
                </p>
                <label>
                  Подтвердите пароль
                  <input
                    type="password"
                    name="confirmPassword"
                    required
                    minlength="8"
                    maxlength="100"
                    autocomplete="new-password"
                    placeholder="Введите пароль ещё раз"
                    aria-describedby="passwordRules"
                  />
                </label>
              `
            : ""}
          <div class="error" id="authError" role="alert"></div>
          <button type="submit" class="button dark">
            ${mode === "login" ? "Войти" : "Создать аккаунт"} ↗
          </button>
          ${mode === "login"
            ? html`
                <button type="button" class="text-link account-action" data-action="forgot-password">
                  Забыли пароль?
                </button>
              `
            : ""}
          <small>
            Пароль защищён серверным хешированием.
            <button
              type="button"
              class="text-link"
              data-action="info"
              data-info="Конфиденциальность"
            >
              Как хранятся данные
            </button>
          </small>
        </form>
      </div>
    `,
  );
}
// Ссылка «Войти и оформить заказ» ведёт на account.html?next=checkout: после входа возвращаем к заказу.
function goToCheckout() {
  if (new URLSearchParams(location.search).get("next") !== "checkout") return false;
  location.href = "checkout.html";
  return true;
}
// Подтверждение почты после регистрации (или входа в неподтверждённый аккаунт).
function verifyEmail(address) {
  showAccountContent(
    "Подтверждение почты",
    html`
      <div class="account-auth">
        <h2>Подтвердите почту</h2>
        <p class="note">
          Мы отправили 6-значный код на ${esc(address)}. Он действует 15 минут. Проверьте папку
          «Спам».
        </p>
        <form id="verify-email" class="form-grid">
          <input type="hidden" name="email" value="${esc(address)}" />
          <label>
            Код из письма
            <input
              type="text"
              name="code"
              required
              inputmode="numeric"
              pattern="[0-9]{6}"
              maxlength="6"
              autocomplete="one-time-code"
              placeholder="000000"
            />
          </label>
          <div class="error" role="alert"></div>
          <button type="submit" class="button dark">Подтвердить ↗</button>
          <button
            type="button"
            class="text-link account-action"
            data-action="resend-verify"
            data-email="${esc(address)}"
          >
            Отправить код ещё раз
          </button>
          <button type="button" class="text-link account-action" data-action="register-tab">
            Изменить email
          </button>
        </form>
      </div>
    `,
  );
}
// Восстановление пароля: шаг 1 — email, шаг 2 — код из письма и новый пароль.
function forgotPassword(address = "") {
  showAccountContent(
    "Восстановление пароля",
    html`
      <div class="account-auth">
        <h2>Забыли пароль?</h2>
        <p class="note">Укажите email аккаунта: мы отправим на него 6-значный код.</p>
        <form id="forgot" class="form-grid">
          <label>
            Email
            <input
              type="email"
              name="email"
              required
              autocomplete="email"
              value="${esc(address)}"
              placeholder="you@example.com"
            />
          </label>
          <div class="error" role="alert"></div>
          <button type="submit" class="button dark">Отправить код ↗</button>
          <button type="button" class="text-link account-action" data-action="login-tab">
            Вернуться ко входу
          </button>
        </form>
      </div>
    `,
  );
}
function resetPassword(address) {
  showAccountContent(
    "Новый пароль",
    html`
      <div class="account-auth">
        <h2>Введите код из письма</h2>
        <p class="note">
          Если аккаунт с адресом ${esc(address)} существует, мы отправили на него код. Он действует
          10 минут. Проверьте папку «Спам».
        </p>
        <form id="reset-password" class="form-grid">
          <input type="hidden" name="email" value="${esc(address)}" />
          <label>
            Код из письма
            <input
              type="text"
              name="code"
              required
              inputmode="numeric"
              pattern="[0-9]{6}"
              maxlength="6"
              autocomplete="one-time-code"
              placeholder="000000"
            />
          </label>
          <label>
            Новый пароль
            <input
              type="password"
              name="password"
              required
              minlength="8"
              maxlength="100"
              autocomplete="new-password"
            />
          </label>
          <label>
            Повторите пароль
            <input
              type="password"
              name="confirmPassword"
              required
              minlength="8"
              maxlength="100"
              autocomplete="new-password"
            />
          </label>
          <p class="note">
            8–100 символов: заглавная и строчная латинские буквы, минимум одна цифра, без пробелов.
          </p>
          <div class="error" role="alert"></div>
          <button type="submit" class="button dark">Сменить пароль ↗</button>
          <button
            type="button"
            class="text-link account-action"
            data-action="resend-code"
            data-email="${esc(address)}"
          >
            Отправить код ещё раз
          </button>
        </form>
      </div>
    `,
  );
}
async function account() {
  if (!$("#accountContents")) {
    location.href = "account.html";
    return;
  }
  if (!user) return auth();
  const { orders } = await api("/orders");
  showAccountContent(
    "Привет, " + user.name,
    html`
      <div class="account-overview">
        <section class="account-card">
          <div class="eyebrow">ПРОФИЛЬ</div>
          <h2>${esc(user.name)}</h2>
          <p class="note">${esc(user.email)}</p>
          ${user.isAdmin
            ? '<a class="button dark" href="admin.html">Управление товарами ↗</a>'
            : ""}
          <form id="profile" class="form-grid">
            <label>
              Имя
              <input
                type="text"
                name="name"
                required
                maxlength="60"
                autocomplete="name"
                value="${esc(user.name)}"
              />
            </label>
            <div class="error" role="alert"></div>
            <button type="submit" class="button dark">Сохранить имя</button>
          </form>
          <button type="button" class="text-link" data-action="logout">Выйти из аккаунта</button>
        </section>
        <section class="account-card">
          <div class="eyebrow">ВАШ ВЫБОР</div>
          <h2>Избранное · ${favorites.length}</h2>
          <p class="note">Сохранённые наушники всегда под рукой.</p>
          <a class="button" href="catalog.html?filter=favorites">Открыть избранное ↗</a>
        </section>
      </div>
      <div class="account-overview one">
        <section class="account-card">
          <h2>Изменить пароль</h2>
          <p class="note">
            Минимум 8 символов: заглавная и строчная латинские буквы, цифра, без пробелов.
          </p>
          <form id="change-password" class="form-grid">
            <label>
              Текущий пароль
              <input
                type="password"
                name="currentPassword"
                required
                autocomplete="current-password"
                maxlength="100"
              />
            </label>
            <label>
              Новый пароль
              <input
                type="password"
                name="password"
                required
                minlength="8"
                maxlength="100"
                autocomplete="new-password"
              />
            </label>
            <label>
              Повторите новый пароль
              <input
                type="password"
                name="confirmPassword"
                required
                minlength="8"
                maxlength="100"
                autocomplete="new-password"
              />
            </label>
            <div class="error" role="alert"></div>
            <button type="submit" class="button dark">Изменить пароль</button>
          </form>
        </section>
      </div>
      <section class="account-orders">
        <h3>Мои заказы</h3>
        ${orders.length
          ? orders.map(orderHtml).join("")
          : '<p class="note">Заказов пока нет. Самое время найти свой звук.</p>'}
        <button type="button" class="button dark wide" data-action="shop">В каталог ↗</button>
      </section>
    `,
  );
}
function orderHtml(o) {
  return html`
    <div class="order">
      <strong>Заказ № ${esc(o.number)}</strong>
      <br />
      ${esc(o.date)} · ${money(o.total)}
      <br />
      ${o.items.map((i) => esc(i.name) + " × " + i.qty).join("<br>")}
      <br />
      <strong>${esc(!o.status || o.status === "Ожидает подтверждения" ? "Оформлен" : o.status)}</strong>
      <br />
      ${o.deliveryMethod === "pickup" ? "Самовывоз" : "Доставка"}: ${esc(o.city)}, ${esc(o.address)}
      ${!o.status || o.status === "Оформлен" || o.status === "Ожидает подтверждения"
        ? html`<br /><button type="button" class="text-link order-cancel" data-action="cancel-order" data-number="${esc(o.number)}">Отменить заказ</button>`
        : ""}
    </div>
  `;
}
function checkout() {
  if (!subtotal()) {
    location.href = "cart.html";
    return;
  }
  if (!user) {
    location.href = "account.html?next=checkout";
    return;
  }
  if (!$("#checkoutContents")) {
    location.href = "checkout.html";
    return;
  }
  renderCheckout();
}
function renderCheckout() {
  if (!$("#checkoutContents")) return;
  if (!subtotal()) {
    location.href = "cart.html";
    return;
  }
  if (!user) {
    $("#checkoutContents").innerHTML = html`
      <div class="empty-cart">
        <div class="success-mark">♧</div>
        <h2>Войдите, чтобы оформить заказ</h2>
        <p>
          Заказы оформляют зарегистрированные покупатели: так вы увидите историю заказов и получите
          подтверждение на почту. Корзина сохранится.
        </p>
        <a class="button dark" href="account.html?next=checkout">Войти или зарегистрироваться ↗</a>
      </div>
    `;
    return;
  }
  $("#checkoutContents").innerHTML = html`
    <div class="checkout-layout">
      <form id="checkout" class="form-grid checkout-form">
        <h2>Контактные данные</h2>
        <label>
          Имя получателя
          <input
            type="text"
            name="name"
            required
            maxlength="60"
            autocomplete="name"
            value="${esc(user.name)}"
            placeholder="Имя и фамилия"
          />
        </label>
        <p class="note">Подтверждение заказа придёт на ${esc(user.email)}.</p>
        <div class="form-columns">
          <label>
            Телефон
            <input
              name="phone"
              type="tel"
              inputmode="tel"
              required
              pattern="\+7 7\d{2} \d{3}-\d{2}-\d{2}"
              title="Казахстанский номер: +7 7XX XXX-XX-XX"
              maxlength="17"
              autocomplete="tel"
              placeholder="+7 7XX XXX-XX-XX"
            />
          </label>
        </div>
        <h2>Способ получения</h2>
        <div class="payment-options">
          <label class="payment-option">
            <input type="radio" name="delivery" value="courier" ${deliveryMethod === "courier" ? "checked" : ""} />
            <span>
              <strong>Курьером</strong>
              <small>2 000 ₸, бесплатно от 30 000 ₸</small>
            </span>
            <b>↗</b>
          </label>
          <label class="payment-option">
            <input type="radio" name="delivery" value="pickup" ${deliveryMethod === "pickup" ? "checked" : ""} />
            <span>
              <strong>Самовывоз</strong>
              <small>Пункт выдачи SoundCore · бесплатно</small>
            </span>
            <b>◇</b>
          </label>
        </div>
        <label>
          Город
          <input
            type="text"
            name="city"
            required
            maxlength="80"
            autocomplete="address-level2"
            placeholder="Например, Усть-Каменогорск"
          />
        </label>
        <label id="addressField" ${deliveryMethod === "pickup" ? "hidden" : ""}>
          Адрес доставки
          <input
            type="text"
            name="address"
            ${deliveryMethod === "pickup" ? "" : "required"}
            minlength="5"
            maxlength="200"
            autocomplete="street-address"
            placeholder="Улица, дом, квартира"
          />
        </label>
        <p class="note" id="pickupNote" ${deliveryMethod === "pickup" ? "" : "hidden"}>
          Адрес пункта выдачи сообщим при подтверждении заказа.
        </p>
        <h2>Способ оплаты</h2>
        <div class="payment-options">
          <label class="payment-option">
            <input type="radio" name="payment" value="cash" checked disabled />
            <span>
              <strong>При получении</strong>
              <small>Оплатите заказ при передаче</small>
            </span>
            <b>₸</b>
          </label>
        </div>
        <label class="check-label">
          <input type="checkbox" required />
          Подтверждаю правильность контактных данных и адреса.
        </label>
        <div id="checkoutError" class="error" role="alert"></div>
        <button type="submit" id="checkoutSubmit" class="button dark wide">
          Оформить заказ ↗
        </button>
        <a href="cart.html" class="continue-shopping">← Вернуться в корзину</a>
      </form>
      <aside>${summaryHtml(false)}</aside>
    </div>
  `;
}
const info = {
  "Доставка и оплата":
    "Доставка по Казахстану — 2 000 ₸, для заказов от 30 000 ₸ бесплатно. " +
    "Доступный способ расчёта — при получении. Онлайн-оплата картой появится " +
    "после подключения платёжного сервиса.",
  "Возврат и гарантия":
    "Сохраните упаковку, комплектацию и документы на покупку. По вопросам " +
    "возврата, обмена или гарантии обратитесь через раздел «Свяжитесь с нами» на " +
    "странице «О нас». Условия зависят от товара, его состояния и подтверждения " +
    "покупки.",
  "Частые вопросы":
    "Как выбрать? Откройте карточку модели и сравните характеристики, посадку и " +
    "автономность. Как заказать? Добавьте товары в корзину и заполните " +
    "контактные данные. Нужен ли аккаунт? Можно оформить заказ как гость. " +
    "Промокод SOUND10 даёт 10% скидки.",
  "О SoundCore":
    "SoundCore — пространство для тех, кто любит музыку. Помогаем найти свою " +
    "пару для любимых плейлистов, разговоров и повседневных открытий.",
  "Поддержка SoundCore":
    "Оставьте вопрос или пожелание. Обращение будет отправлено магазину и сохранено на сервере.",
  "Сообщество SoundCore":
    "Музыка объединяет. Делитесь любимыми треками и находками с друзьями, а за " +
    "новыми моделями следите в разделе «Новинки».",
  Конфиденциальность:
    "Товары, аккаунты и заказы хранятся в базе на сервере. Пароли хранятся в виде " +
    "хешей. Корзина и избранное хранятся в браузере, а для вошедшего пользователя " +
    "ещё и на сервере. Обращения в поддержку сохраняются в базе магазина. " +
    "Номера карт, CVC/CVV и банковские коды не запрашиваются и не сохраняются: " +
    "заказ оплачивается при получении.",
};
function information(title) {
  open(
    title,
    html`
      <p class="detail-text">${info[title] || ""}</p>
      ${title === "Поддержка SoundCore"
        ? html`
            <form id="support" class="form-grid">
              <label>
                Email
                <input name="email" type="email" required />
              </label>
              <label>
                Сообщение
                <input type="text" name="message" required minlength="5" maxlength="500" />
              </label>
              <div class="error" role="alert"></div>
              <button type="submit" class="button dark">Отправить обращение ↗</button>
            </form>
          `
        : '<button type="button" class="button dark wide" data-action="close">Понятно</button>'}
    `,
  );
}
document.addEventListener("click", async (e) => {
  let b = e.target.closest("[data-action],a[data-filter]");
  if (!b) return;
  let id = Number(b.dataset.id),
    a = b.dataset.action;
  if (b.matches("a[data-filter]")) {
    filter = b.dataset.filter;
    brand = type = "all";
    render();
  }
  switch (a) {
    case "burger":
      $("#navigation").classList.toggle("open");
      b.setAttribute("aria-expanded", $("#navigation").classList.contains("open"));
      break;
    case "search":
      closeIfOpen();
      if (!$("#catalog")) {
        location.href = "catalog.html?search=1";
        break;
      }
      $("#catalog").scrollIntoView();
      $("#search").focus();
      break;
    case "account":
      account();
      break;
    case "cart":
      cartView();
      break;
    case "close":
      close();
      break;
    case "product":
      await detail(id);
      break;
    case "add":
      add(id);
      break;
    case "add-detail": {
      const qty = Number($("#detailQty")?.textContent) || 1;
      add(id, qty);
      $("#detailQty").textContent = 1;
      $('[data-action="detail-qty"][data-delta="-1"]').disabled = true;
      $('[data-action="detail-qty"][data-delta="1"]').disabled = false;
      break;
    }
    case "detail-qty": {
      const n = Math.min(20, Math.max(1, Number($("#detailQty").textContent) + Number(b.dataset.delta)));
      $("#detailQty").textContent = n;
      $('[data-action="detail-qty"][data-delta="-1"]').disabled = n <= 1;
      $('[data-action="detail-qty"][data-delta="1"]').disabled = n >= 20;
      break;
    }
    case "card-qty":
      cart[id] = Math.max(0, Math.min(20, (cart[id] || 0) + Number(b.dataset.delta)));
      if (!cart[id]) delete cart[id];
      saveCart();
      break;
    case "favorite":
      favorites = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
      write("favorites", favorites);
      render();
      pushState();
      toast(favorites.includes(id) ? "Добавлено в избранное" : "Удалено из избранного");
      break;
    case "favorites":
      location.href = "catalog.html?filter=favorites";
      break;
    case "filter":
      filter = b.dataset.filter;
      syncUrl();
      render();
      break;
    case "reset":
      filter = "all";
      brand = type = "all";
      query = "";
      sort = "popular";
      history.replaceState(null, "", "catalog.html");
      $("#search").value = "";
      $("#sort").value = "popular";
      render();
      break;
    case "qty":
      // В корзине количество может дойти до 0 — товар остаётся, удаляется кнопкой «Удалить».
      cart[id] = Math.max(0, Math.min(20, (cart[id] || 0) + Number(b.dataset.delta)));
      saveCart();
      cartView();
      break;
    case "remove":
      delete cart[id];
      saveCart();
      cartView();
      break;
    case "checkout":
      if (!subtotal()) {
        toast("Укажите количество хотя бы у одного товара.");
        break;
      }
      checkout();
      break;
    case "top":
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
      break;
    case "shop":
      close();
      location.href = "catalog.html";
      break;
    case "login-tab":
      auth("login");
      break;
    case "forgot-password":
      forgotPassword($('input[name="email"]', b.form)?.value || "");
      break;
    case "resend-verify":
      try {
        await api("/register/resend", { email: b.dataset.email });
        toast("Новый код отправлен, если аккаунт ждёт подтверждения");
      } catch (error) {
        toast(error.message);
      }
      break;
    case "resend-code":
      try {
        await api("/password/forgot", { email: b.dataset.email });
        toast("Новый код отправлен, если аккаунт существует");
      } catch (error) {
        toast(error.message);
      }
      break;
    case "register-tab":
      auth("register");
      break;
    case "cancel-order":
      if (!confirm("Отменить заказ " + b.dataset.number + "?")) break;
      b.disabled = true;
      try {
        await api("/orders/" + encodeURIComponent(b.dataset.number) + "/cancel", {});
        toast("Заказ отменён");
        await account();
      } catch (error) {
        toast(error.message);
        b.disabled = false;
      }
      break;
    case "logout":
      try {
        await flushState();
        await api("/logout", {});
        user = null;
        cart = {};
        favorites = [];
        write("cart", cart);
        write("favorites", favorites);
        render();
        auth();
        toast("Вы вышли из аккаунта");
      } catch (error) {
        toast(error.message);
      }
      break;
    case "info":
      information(b.dataset.info);
      break;
    case "hero":
      heroIndex = (heroIndex + 1) % 3;
      let p = products[heroIndex % products.length];
      if (!p) break;
      $(".hero-art img").src = productImage(p);
      $(".hero-art img").alt = p.name;
      $(".hero-product strong").textContent = p.name;
      $(".hero-product button").dataset.id = p.id;
      $(".hero-pagination b").textContent = "0" + (heroIndex + 1);
      break;
  }
  if (e.target.closest('nav a,nav button:not([data-action="burger"])'))
    $("#navigation").classList.remove("open");
});
function closeIfOpen() {
  if (modal.open) close();
}
$("#search")?.addEventListener("input", (e) => {
  query = e.target.value;
  render();
});
$("#sort")?.addEventListener("change", (e) => {
  sort = e.target.value;
  render();
});
document.addEventListener("submit", async (e) => {
  let f = e.target;
  e.preventDefault();
  if (f.id === "subscribe") {
    write("subscription", $("#subscribeEmail")?.value);
    toast("Подписка сохранена. Ты в списке!");
    f.reset();
  }
  if (f.id === "coupon") {
    if ($("input", f).value.trim().toUpperCase() === "SOUND10") {
      discount = true;
      write("discount", true);
      cartView();
      toast("Скидка 10% применена");
    } else toast("Промокод не найден. Попробуй SOUND10");
  }
  if (f.id === "support") {
    const submit = $("button[type=submit]", f),
      errorBox = $(".error", f) || { textContent: "" };
    errorBox.textContent = "";
    setLoading(submit, true);
    try {
      await api("/support", Object.fromEntries(new FormData(f)));
      f.reset();
      open(
        "Обращение отправлено",
        html`
          <div class="success">
            <div class="success-mark">✓</div>
            <p>Спасибо! Обращение сохранено в базе магазина.</p>
            <button type="button" class="button dark" data-action="close">Готово</button>
          </div>
        `,
      );
    } catch (error) {
      errorBox.textContent = error.message;
    } finally {
      setLoading(submit, false);
    }
  }
    if ([
      "auth",
      "profile",
      "change-password",
      "forgot",
      "reset-password",
      "verify-email",
    ].includes(f.id)) {
    const data = Object.fromEntries(new FormData(f));
    const errorBox = $(".error", f);
    const submit = $("button[type=submit]", f);
    errorBox.textContent = "";
    setLoading(submit, true);
    try {
      if (data.confirmPassword !== undefined && data.password !== data.confirmPassword)
        throw new Error("Пароли не совпадают.");
      const createsPassword =
        (f.id === "auth" && authMode === "register") ||
        f.id === "change-password" ||
        f.id === "reset-password";
      if (
        createsPassword &&
        !/^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])[^\s]{8,100}$/.test(data.password || "")
      ) {
        throw new Error(
          "Пароль: от 8 до 100 символов, заглавная и строчная латинские буквы, минимум одна цифра, без пробелов.",
        );
      }
      if (f.id === "auth") {
        const result = await api(authMode === "register" ? "/register" : "/login", data);
        if (result.needsVerification) {
          verifyEmail(result.email);
          toast("Код подтверждения отправлен на почту");
        } else {
          user = result.user;
          await loadAccountState(true);
          if (goToCheckout()) return;
          await account();
          toast("Добро пожаловать, " + user.name);
        }
      } else if (f.id === "verify-email") {
        user = (await api("/register/verify", data)).user;
        await loadAccountState(true);
        if (goToCheckout()) return;
        await account();
        toast("Почта подтверждена. Добро пожаловать, " + user.name);
      } else if (f.id === "profile") {
        user = (await api("/profile", data, "PATCH")).user;
        await account();
        toast("Имя сохранено");
      } else if (f.id === "change-password") {
        await api("/password", data);
        f.reset();
        toast("Пароль изменён. Другие сеансы завершены.");
      } else if (f.id === "forgot") {
        await api("/password/forgot", data);
        resetPassword(data.email.trim().toLowerCase());
        toast("Если аккаунт существует, код отправлен на почту");
      } else if (f.id === "reset-password") {
        await api("/password/reset", data);
        user = null;
        auth("login");
        toast("Пароль изменён. Войдите с новым паролем.");
      }
    } catch (error) {
      if (f.id === "auth" && error.data?.needsVerification) {
        // Вход в неподтверждённый аккаунт: отправляем свежий код и открываем ввод кода.
        await api("/register/resend", { email: error.data.email }).catch(() => {});
        verifyEmail(error.data.email);
        toast("Подтвердите почту: код отправлен");
      } else errorBox.textContent = error.message;
    } finally {
      setLoading(submit, false);
    }
  }
  if (f.id === "checkout") {
    if (!subtotal()) return cartView();
    let data = Object.fromEntries(new FormData(f));
    const pickup = deliveryMethod === "pickup";
    if (!data.name.trim() || !data.city.trim() || (!pickup && data.address.trim().length < 5)) {
      $("#checkoutError").textContent = pickup ? "Проверьте имя и город." : "Проверьте имя, город и адрес.";
      return;
    }
    if (!isKzPhone(data.phone)) {
      $("#checkoutError").textContent = "Введите казахстанский номер в формате +7 7XX XXX-XX-XX.";
      return;
    }
    let order;
    const submit = $("#checkoutSubmit");
    setLoading(submit, true);
    try {
      const result = await api("/orders", {
        ...data,
        delivery: deliveryMethod,
        coupon: discount ? "SOUND10" : "",
        items: Object.entries(cart)
          .filter(([, qty]) => qty > 0)
          .map(([id, qty]) => ({ id: Number(id), qty })),
      });
      order = result.order;
    } catch (error) {
      $("#checkoutError").textContent = error.message;
      return;
    } finally {
      setLoading(submit, false);
    }
    const number = order.number,
      t = { total: order.total };
    cart = {};
    discount = false;
    write("discount", false);
    saveCart();
    $("#checkoutContents").innerHTML = html`
      <div class="order-success">
        <div class="success-mark">✓</div>
        <div class="eyebrow">ВАШ ВЫБОР СОХРАНЁН</div>
        <h2>Заказ № ${number}</h2>
        <p>
          Сумма:
          <strong>${money(t.total)}</strong>
          <br />
          Оплата при получении
          <br />
          ${pickup ? "Самовывоз" : "Доставка"}: ${esc(order.city)}, ${esc(order.address)}
        </p>
        <p class="note">
          Подтверждение отправлено на ${esc(user.email)}. Заказ можно посмотреть в личном кабинете.
          Статус: оформлен.
        </p>
        <div class="order-success-actions">
          <a href="catalog.html" class="button dark">Продолжить покупки ↗</a>
          <a href="account.html" class="button">Мои заказы</a>
        </div>
      </div>
    `;
    $(".checkout-page").scrollIntoView();
  }
});

if ($("#search") && new URLSearchParams(location.search).has("search")) $("#search").focus();

// Телефон: маска +7 7XX XXX-XX-XX. Принимает ввод с 8, 7 или +7 в начале.
function kzDigits(value) {
  let digits = String(value).replace(/\D/g, "");
  if (digits[0] === "7" || digits[0] === "8") digits = digits.slice(1);
  // Номер без кода страны не начинается с 8; полный номер, вставленный после «+7 », содержит лишний код.
  if (digits[0] === "8" || (digits.length > 10 && digits[0] === "7")) digits = digits.slice(1);
  return digits.slice(0, 10);
}
function formatKzPhone(value) {
  const d = kzDigits(value);
  if (!d) return "";
  return (
    "+7 " + d.slice(0, 3) + (d.length > 3 ? " " + d.slice(3, 6) : "") +
    (d.length > 6 ? "-" + d.slice(6, 8) : "") + (d.length > 8 ? "-" + d.slice(8, 10) : "")
  );
}
const isKzPhone = (value) => /^7\d{9}$/.test(kzDigits(value));
document.addEventListener("input", (e) => {
  if (!e.target.matches?.('input[name="phone"]')) return;
  const deleting = e.inputType?.startsWith("delete");
  const formatted = formatKzPhone(e.target.value);
  e.target.value = deleting || formatted ? formatted : "+7 ";
});
document.addEventListener("focusin", (e) => {
  if (e.target.matches?.('input[name="phone"]') && !e.target.value) e.target.value = "+7 ";
});
document.addEventListener("change", (e) => {
  if (e.target.matches("select[data-filter-select]")) {
    const select = e.target;
    if (select.dataset.filterSelect === "brand") brand = select.value;
    else type = select.value;
    syncUrl();
    render();
    $("#" + select.id)?.focus();
    return;
  }
  if (e.target.matches('input[name="delivery"]')) {
    deliveryMethod = e.target.value;
    const pickup = deliveryMethod === "pickup";
    $("#addressField").hidden = pickup;
    $("#pickupNote").hidden = !pickup;
    $('#addressField input').required = !pickup;
    $("#checkoutError").textContent = "";
    $(".checkout-layout aside").innerHTML = summaryHtml(false);
  }
});
async function initialize() {
  try {
    products = (await api("/products")).products;
    // Удаляем устаревшие ссылки из корзины; цены всегда поступают с сервера.
    cart = Object.fromEntries(
      Object.entries(cart).filter(
        ([id, qty]) =>
          products.some((p) => p.id === Number(id)) &&
          Number.isInteger(qty) &&
          qty >= 0 &&
          qty <= 20,
      ),
    );
    // Старые ссылки вида ?filter=Apple открывают каталог с выбранным брендом.
    if (!COLLECTIONS.includes(filter)) {
      if (products.some((p) => p.brand === filter)) brand = filter;
      filter = "all";
    }
    if (brand !== "all" && !products.some((p) => p.brand === brand)) brand = "all";
    if (type !== "all" && !HEADPHONE_TYPES.includes(type)) type = "all";
    user = (await api("/me")).user;
    if (user) await loadAccountState(false);
    localStorage.removeItem("sc_user");
    localStorage.removeItem("sc_users");
    if ($(".page-title sup") && $("#catalog")) $(".page-title sup").textContent = products.length;
    favorites = favorites.filter((id) => productById(id));
    if ($(".hero-product") && products.length) {
      const hero = products[0];
      $(".hero-art img").src = productImage(hero);
      $(".hero-art img").alt = hero.name;
      $(".hero-product strong").textContent = hero.name;
      $(".hero-product button").dataset.id = hero.id;
    }
    render();
    renderCartPage();
    if ($("#checkoutContents")) renderCheckout();
    if ($("#accountContents")) {
      if (user && goToCheckout()) return;
      await account();
    }
  } catch (error) {
    console.error("Не удалось загрузить страницу SoundCore:", error);
    const target =
      $("#accountContents") || $("#catalog") || $("#cartContents") || $("#checkoutContents");
    if (target)
      target.innerHTML =
        '<p class="error" role="alert">Не удалось загрузить данные. Проверьте запуск сервера и обновите страницу.</p>';
    toast("Нет связи с сервером. Обновите страницу.");
  }
}
window.soundcoreReady = initialize();
