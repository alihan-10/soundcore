"use strict";
// Любое изменение повторно проверяется сервером. Скрытие ссылки не является защитой.
let adminProducts = [],
  adminEditing = null,
  adminImage = "",
  adminQuery = "";
const adminRoot = document.querySelector("#adminContents");
const adminInput = (label, name, value = "", type = "text", extra = "") => html`
  <label>
    ${label}
    <input type="${type}" name="${name}" value="${esc(value)}" ${extra} />
  </label>
`;
async function adminLoad() {
  const { user: sessionUser } = await api("/me");
  if (!sessionUser?.isAdmin) {
    adminRoot.innerHTML = html`
      <div class="account-auth">
        <h2>${sessionUser ? "Доступ ограничен" : "Войдите в аккаунт"}</h2>
        <p>Управлять товарами могут только администраторы.</p>
        <a class="button dark" href="account.html">
          ${sessionUser ? "В личный кабинет" : "Перейти ко входу"} ↗
        </a>
      </div>
    `;
    return;
  }
  adminProducts = (await api("/admin/products")).products;
  adminRoot.innerHTML = html`
    <div class="admin-toolbar">
      <label class="admin-search">
        Поиск товаров
        <input
          type="search"
          id="adminSearch"
          placeholder="Название или бренд"
          value="${esc(adminQuery)}"
        />
      </label>
      <button type="button" class="button dark" data-admin="new">+ Добавить товар</button>
    </div>
    <p class="note" id="adminCount"></p>
    <div id="adminEditor"></div>
    <div class="admin-list" id="adminList"></div>
    <div class="admin-db">
      <h2>База данных</h2>
      <p class="note">
        Живые данные базы этого сервера: можно изменять и удалять строки. Секретные поля (хеши
        паролей, кодов, сессий) скрыты и недоступны. Товары правятся в разделе выше.
      </p>
      <button type="button" class="button" data-dbload>Показать таблицы</button>
      <div id="adminDb"></div>
      <div class="db-console">
        <h3>SQL-запрос</h3>
        <textarea id="sqlText" rows="3" spellcheck="false" placeholder="SELECT * FROM users"></textarea>
        <label class="db-confirm">
          <input type="checkbox" id="sqlWrite" />
          Разрешить изменение базы (INSERT, UPDATE, DELETE, CREATE TABLE, DROP TABLE для своих таблиц)
        </label>
        <div class="db-examples">
          <button type="button" class="text-link" data-sqlexample="SELECT * FROM users">пользователи</button>
          <button type="button" class="text-link" data-sqlexample="SELECT id, date(created_at/1000,'unixepoch') AS day FROM orders">заказы по дням</button>
          <button type="button" class="text-link" data-sqlexample="CREATE TABLE demo (id INTEGER, note TEXT)">создать таблицу demo</button>
          <button type="button" class="text-link" data-sqlexample="DROP TABLE demo">удалить таблицу demo</button>
        </div>
        <button type="button" class="button dark" data-sqlrun>Выполнить</button>
        <div id="sqlResult"></div>
      </div>
    </div>
  `;
  adminRenderList();
}
function adminRenderList() {
  const filtered = adminProducts.filter((p) =>
    (p.name + " " + p.brand).toLowerCase().includes(adminQuery.toLowerCase()),
  );
  $("#adminCount").textContent = `Показано ${filtered.length} из ${adminProducts.length}`;
  $("#adminList").innerHTML = filtered.length
    ? filtered
        .map(
          (p) => html`
            <article class="admin-product">
              <img src="${esc(productImage(p))}" alt="${esc(p.name)}" loading="lazy" />
              <div class="admin-product-info">
                <span class="eyebrow">${esc(p.brand)}</span>
                <h2>${esc(p.name)}</h2>
                <strong>${money(p.price)}</strong>
                <p class="note">
                  ${p.new ? "Новинка · " : ""}${p.sale ? "Со скидкой" : "В каталоге"}
                </p>
              </div>
              <div class="admin-product-actions">
                <button type="button" class="button" data-admin="edit" data-id="${p.id}">
                  Редактировать
                </button>
                <button
                  type="button"
                  class="text-link admin-danger"
                  data-admin="delete"
                  data-id="${p.id}"
                >
                  Удалить
                </button>
              </div>
            </article>
          `,
        )
        .join("")
    : '<div class="account-card"><p>Товары не найдены. Измените поиск или добавьте новый товар.</p></div>';
}
function adminSpecRow(key = "", value = "") {
  return html`
    <div class="admin-spec-row">
      <label>
        Характеристика
        <input
          type="text"
          name="specKey"
          required
          maxlength="100"
          value="${esc(key)}"
          placeholder="Например, Bluetooth"
        />
      </label>
      <label>
        Значение
        <input
          type="text"
          name="specValue"
          required
          maxlength="500"
          value="${esc(value)}"
          placeholder="Например, 5.4"
        />
      </label>
      <button
        type="button"
        class="admin-remove"
        data-admin="remove-spec"
        aria-label="Удалить характеристику"
      >
        ×
      </button>
    </div>
  `;
}
function adminEdit(product = null) {
  adminEditing = product?.id ?? null;
  adminImage = product?.img || "";
  const p = product || {
    brand: "",
    name: "",
    price: "",
    old: "",
    desc: "Беспроводные · TWS",
    color: "",
    highlight: "",
    overview: "",
    source: "",
    specs: { Bluetooth: "" },
  };
  $("#adminEditor").innerHTML = html`
    <section class="admin-editor account-card">
      <div class="section-head">
        <h2>${product ? "Редактирование товара" : "Новый товар"}</h2>
        <button type="button" class="text-link" data-admin="cancel">Закрыть ✕</button>
      </div>
      <form id="adminProductForm" class="form-grid">
        <div class="form-columns">
          ${adminInput(
            "Бренд",
            "brand",
            p.brand,
            "text",
            'required maxlength="60" list="adminBrands"',
          )}${adminInput("Полное название", "name", p.name, "text", 'required maxlength="120"')}
        </div>
        <datalist id="adminBrands">
          ${[...new Set(adminProducts.map((p) => p.brand))]
            .map((b) => `<option value="${esc(b)}"></option>`)
            .join("")}
        </datalist>
        <div class="form-columns">
          ${adminInput(
            "Цена, ₸",
            "price",
            p.price,
            "number",
            'required min="1" max="100000000" step="1"',
          )}${adminInput(
            "Старая цена, ₸",
            "old",
            p.old || "",
            "number",
            'min="0" max="100000000" step="1"',
          )}
        </div>
        <div class="admin-checks">
          <label class="check-label">
            <input type="checkbox" name="new" ${p.new ? "checked" : ""} />
            Новинка
          </label>
          <label class="check-label">
            <input type="checkbox" name="sale" ${p.sale ? "checked" : ""} />
            Скидка
          </label>
        </div>
        <h3>Изображение</h3>
        <div class="admin-image-editor">
          <div id="adminImagePreview">
            ${adminImage
              ? `<img src="${esc(productImage(p))}" alt="Изображение товара" />`
              : "Выберите изображение"}
          </div>
          <div class="form-grid">
            <label>
              Загрузить с компьютера
              <input id="adminImageFile" type="file" accept="image/jpeg,image/png,image/webp" />
            </label>
            <small>JPG, PNG или WebP, до 400 КБ.</small>
            ${adminInput(
              "Или HTTPS-ссылка / имя файла из assets",
              "imageUrl",
              adminImage.startsWith("data:") ? "" : adminImage,
              "text",
              'maxlength="2048" placeholder="https://… или airpods-4.jpg"',
            )}
          </div>
        </div>
        <div class="form-columns">
          ${adminInput(
            "Тип и конструкция",
            "desc",
            p.desc,
            "text",
            'required maxlength="150"',
          )}${adminInput("Цвет", "color", p.color, "text", 'maxlength="80"')}
        </div>
        ${adminInput(
          "Ключевые особенности",
          "highlight",
          p.highlight,
          "text",
          'required maxlength="200" placeholder="ANC · Bluetooth 5.4 · до 40 ч"',
        )}
        <label>
          Описание
          <textarea name="overview" required maxlength="4000" rows="4">${esc(p.overview)}</textarea>
        </label>
        ${adminInput(
          "Страница производителя (необязательно)",
          "source",
          p.source,
          "url",
          'maxlength="2048" placeholder="https://…"',
        )}
        <h3>Характеристики</h3>
        <div id="adminSpecs">
          ${Object.entries(p.specs)
            .map(([k, v]) => adminSpecRow(k, v))
            .join("")}
        </div>
        <button type="button" class="button" data-admin="add-spec">
          + Добавить характеристику
        </button>
        <div id="adminFormError" class="error" role="alert"></div>
        <div class="admin-form-actions">
          <button type="submit" class="button dark">
            ${product ? "Сохранить изменения" : "Добавить в каталог"}
          </button>
          <button type="button" class="button" data-admin="cancel">Отмена</button>
        </div>
      </form>
    </section>
  `;
  $("#adminEditor").scrollIntoView({ behavior: "smooth", block: "start" });
}
document.addEventListener("input", (e) => {
  if (e.target.id === "adminSearch") {
    adminQuery = e.target.value;
    adminRenderList();
  }
});
document.addEventListener("change", async (e) => {
  if (e.target.id !== "adminImageFile") return;
  const file = e.target.files[0];
  if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 400 * 1024) {
    $("#adminFormError").textContent = "Выберите JPG, PNG или WebP размером до 400 КБ.";
    e.target.value = "";
    return;
  }
  adminImage = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  $('[name="imageUrl"]', $("#adminProductForm")).value = "";
  $("#adminImagePreview").innerHTML = `<img src="${esc(adminImage)}" alt="Изображение товара" />`;
  $("#adminFormError").textContent = "";
});
document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-admin]");
  if (!button) return;
  const action = button.dataset.admin,
    product = adminProducts.find((p) => p.id === Number(button.dataset.id));
  if (action === "new") adminEdit();
  if (action === "edit" && product) adminEdit(product);
  if (action === "cancel") {
    $("#adminEditor").innerHTML = "";
    adminEditing = null;
  }
  if (action === "add-spec") {
    if ($("#adminSpecs").children.length >= 40) return toast("Можно добавить до 40 характеристик.");
    $("#adminSpecs").insertAdjacentHTML("beforeend", adminSpecRow());
  }
  if (action === "remove-spec") {
    if ($("#adminSpecs").children.length <= 1)
      return toast("Оставьте хотя бы одну характеристику.");
    button.closest(".admin-spec-row").remove();
  }
  if (action === "delete" && product)
    open(
      "Удалить товар?",
      html`
        <p>
          «${esc(product.name)}» будет удалён из каталога. Состав оформленных заказов сохранится.
        </p>
        <div class="admin-form-actions">
          <button
            type="button"
            class="button dark"
            data-admin="confirm-delete"
            data-id="${product.id}"
          >
            Да, удалить
          </button>
          <button type="button" class="button" data-action="close">Отмена</button>
        </div>
        <div id="adminDeleteError" class="error" role="alert"></div>
      `,
    );
  if (action === "confirm-delete") {
    button.disabled = true;
    try {
      await api("/admin/products/" + button.dataset.id, {}, "DELETE");
      close();
      await adminLoad();
      toast("Товар удалён");
    } catch (error) {
      $("#adminDeleteError").textContent = error.message;
      button.disabled = false;
    }
  }
});
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "adminProductForm") return;
  e.preventDefault();
  const form = e.target,
    data = Object.fromEntries(new FormData(form)),
    submit = $('button[type="submit"]', form);
  const payload = {
    ...data,
    price: Number(data.price),
    old: Number(data.old || 0),
    new: form.elements.new.checked,
    sale: form.elements.sale.checked,
    img: data.imageUrl.trim() || adminImage,
    specs: [...$("#adminSpecs").children].map((row) => ({
      key: $('[name="specKey"]', row).value,
      value: $('[name="specValue"]', row).value,
    })),
  };
  submit.disabled = true;
  $("#adminFormError").textContent = "";
  try {
    await api(
      "/admin/products" + (adminEditing === null ? "" : "/" + adminEditing),
      payload,
      adminEditing === null ? "POST" : "PUT",
    );
    await adminLoad();
    toast("Товар сохранён в каталоге");
  } catch (error) {
    $("#adminFormError").textContent = error.message;
    submit.disabled = false;
  }
});
window.soundcoreReady.then(adminLoad).catch(() => {
  adminRoot.innerHTML =
    '<p class="error">Не удалось загрузить панель. Проверьте сервер и обновите страницу.</p>';
});

// Просмотр и правка базы данных: вкладки по таблицам, правка и удаление строк, SQL-консоль.
let dbTables = [],
  dbActive = "users",
  dbEditing = null;
const dbCell = (column, value) => {
  if (value === null || value === undefined) return "—";
  if (/(_at)$/.test(column) && Number.isFinite(Number(value)) && Number(value) > 1e11)
    return new Date(Number(value)).toLocaleString("ru-RU");
  return String(value);
};
function dbRender() {
  const table = dbTables.find((t) => t.name === dbActive) || dbTables[0];
  const head = table.columns.map((c) => `<th>${esc(c)}</th>`).join("") + (table.editable ? "<th></th>" : "");
  const body = table.rows
    .map((r, index) => {
      const id = table.ids[index];
      if (dbEditing && dbEditing.table === table.name && dbEditing.rowid === id) {
        const cells = table.columns
          .map((c, i) =>
            table.locked.includes(c) || c === "id" || c === "user_id"
              ? `<td>${esc(dbCell(c, r[i]))}</td>`
              : `<td><input class="db-edit" data-col="${esc(c)}" value="${esc(dbEditing.values[c] ?? "")}" /></td>`,
          )
          .join("");
        return `<tr class="db-editing">${cells}<td class="db-actions"><button type="button" class="button dark" data-dbsave>Сохранить</button> <button type="button" class="text-link" data-dbcancel>Отмена</button></td></tr>`;
      }
      const cells = r.map((v, i) => `<td>${esc(dbCell(table.columns[i], v))}</td>`).join("");
      const actions = table.editable
        ? `<td class="db-actions"><button type="button" class="text-link" data-dbedit="${id}">Изменить</button> <button type="button" class="text-link admin-danger" data-dbdelete="${id}">Удалить</button></td>`
        : "";
      return `<tr>${cells}${actions}</tr>`;
    })
    .join("");
  $("#adminDb").innerHTML = html`
    <div class="db-tabs">
      ${dbTables
        .map(
          (t) =>
            `<button type="button" class="${t.name === table.name ? "button dark" : "button"}" data-dbtab="${esc(t.name)}">${esc(t.name)} (${t.total})</button>`,
        )
        .join("")}
    </div>
    <p class="note">Таблица ${esc(table.name)}: всего записей ${table.total}, показаны последние 20.</p>
    <div class="db-scroll">
      ${
        table.rows.length
          ? `<table class="db-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
          : '<p class="note">В таблице пока нет записей.</p>'
      }
    </div>
  `;
}
async function dbReload() {
  dbTables = (await api("/admin/db")).tables;
  dbEditing = null;
  dbRender();
}
document.addEventListener("click", async (e) => {
  const t = e.target;
  const load = t.closest("[data-dbload]");
  const tab = t.closest("[data-dbtab]");
  const edit = t.closest("[data-dbedit]");
  const del = t.closest("[data-dbdelete]");
  const save = t.closest("[data-dbsave]");
  const cancel = t.closest("[data-dbcancel]");
  const example = t.closest("[data-sqlexample]");
  const run = t.closest("[data-sqlrun]");
  try {
    if (load) {
      load.disabled = true;
      try {
        await dbReload();
        load.textContent = "Обновить";
      } finally {
        load.disabled = false;
      }
    } else if (tab) {
      dbActive = tab.dataset.dbtab;
      dbEditing = null;
      dbRender();
    } else if (edit) {
      const rowid = Number(edit.dataset.dbedit);
      const { values } = await api("/admin/db/row", { table: dbActive, rowid, action: "get" });
      dbEditing = { table: dbActive, rowid, values, original: { ...values } };
      dbRender();
    } else if (cancel) {
      dbEditing = null;
      dbRender();
    } else if (save) {
      const changed = {};
      for (const input of document.querySelectorAll(".db-edit")) {
        if (input.value !== String(dbEditing.original[input.dataset.col] ?? ""))
          changed[input.dataset.col] = input.value;
      }
      if (!Object.keys(changed).length) {
        dbEditing = null;
        return dbRender();
      }
      await api("/admin/db/row", { table: dbActive, rowid: dbEditing.rowid, action: "update", values: changed });
      await dbReload();
      toast("Строка сохранена в базе");
    } else if (del) {
      if (!confirm("Удалить эту строку из таблицы " + dbActive + "? Это действие нельзя отменить.")) return;
      await api("/admin/db/row", { table: dbActive, rowid: Number(del.dataset.dbdelete), action: "delete" });
      await dbReload();
      toast("Строка удалена");
    } else if (example) {
      $("#sqlText").value = example.dataset.sqlexample;
    } else if (run) {
      const sql = $("#sqlText").value,
        write = $("#sqlWrite").checked;
      run.disabled = true;
      try {
        const result = await api("/admin/sql", { sql, confirm: write });
        if (result.kind === "select") {
          $("#sqlResult").innerHTML = result.columns.length
            ? `<p class="note">Строк: ${result.total}${result.total > 200 ? " (показаны первые 200)" : ""}</p><div class="db-scroll"><table class="db-table"><thead><tr>${result.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${result.rows.map((r) => `<tr>${r.map((v, i) => `<td>${esc(dbCell(result.columns[i], v))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
            : '<p class="note">Запрос выполнен, строк нет.</p>';
        } else {
          $("#sqlResult").innerHTML = `<p class="note">Готово. Изменено строк: ${result.changes}.</p>`;
          if (dbTables.length) await dbReload();
        }
      } catch (error) {
        $("#sqlResult").innerHTML = `<p class="error">${esc(error.message)}</p>`;
      } finally {
        run.disabled = false;
      }
    }
  } catch (error) {
    toast(error.message);
  }
});
