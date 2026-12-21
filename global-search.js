/* ══════════════════════════════════════════════════════════════
   One search box for the whole admin.

   Reception used to look a person up in four places: the customer list,
   today's desk, the package list and the sales ledger. Type a name, a
   phone number or a booking number here and the person's bookings,
   packages and recent payments come back together; each line opens the
   screen it belongs to, already filtered.

   Reads only the data the admin has already loaded (cache), so it costs
   no extra request.
   ══════════════════════════════════════════════════════════════ */
import { matchesName } from "./name-search.js";

const STATUS_MN = {
  confirmed: "Баталгаажсан", pending: "Хүлээгдэж буй", completed: "Дууссан",
  cancelled: "Цуцлагдсан", arrived: "Ирсэн", no_show: "Ирээгүй",
};

const digitsOf = (value) => {
  let d = String(value || "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("976")) d = d.slice(3);
  return d;
};

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/* pure: what matches the query, grouped; kept separate so it can be tested */
export function searchAll(query, data, today) {
  const q = String(query || "").trim();
  if (q.length < 2) return null;
  const digits = digitsOf(q);
  /* no letters and at least three digits: a phone number, typed any way */
  const byPhone = digits.length >= 3 && !/\p{L}/u.test(q);
  const lower = q.toLowerCase();
  const nameHit = (name) => !byPhone && matchesName(name || "", q);
  const phoneHit = (phone) => byPhone && digitsOf(phone).includes(digits);

  const customers = (data.customers || [])
    .filter((c) => nameHit(c.full_name) || phoneHit(c.phone))
    .slice(0, 6);

  const names = new Set(customers.map((c) => String(c.full_name || "").trim()).filter(Boolean));
  const phones = new Set(customers.map((c) => digitsOf(c.phone)).filter(Boolean));
  const samePerson = (name, phone) =>
    nameHit(name) || phoneHit(phone) || names.has(String(name || "").trim()) || (phone && phones.has(digitsOf(phone)));

  const bookings = (data.bookings || [])
    .filter((b) => samePerson(b.customer_name, b.phone) || (q.length >= 3 && String(b.ref || "").toLowerCase().includes(lower)))
    .sort((a, b) => {
      /* today and upcoming first, nearest first; then the past, newest first */
      const da = String(a.booked_date || ""), db = String(b.booked_date || "");
      const fa = da >= today, fb = db >= today;
      if (fa !== fb) return fa ? -1 : 1;
      const ka = da + String(a.booked_time || ""), kb = db + String(b.booked_time || "");
      return fa ? ka.localeCompare(kb) : kb.localeCompare(ka);
    })
    .slice(0, 6);

  const packages = (data.contracts || [])
    .filter((c) => samePerson(c.__customer, c.customer_phone))
    .sort((a, b) => (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || String(b.purchased_on || "").localeCompare(String(a.purchased_on || "")))
    .slice(0, 5);

  const sales = (data.sales || [])
    .filter((s) => samePerson(s.customer_name, s.phone))
    .slice(0, 4);

  return { customers, bookings, packages, sales };
}

export function setupGlobalSearch({ getData, switchView, money, today }) {
  const input = document.getElementById("globalSearch");
  const box = document.getElementById("globalSearchResults");
  if (!input || !box || input.dataset.wired) return;
  input.dataset.wired = "1";
  let active = -1;

  const open = (view, field, value) => {
    close();
    input.value = "";
    switchView(view);
    const el = field && document.getElementById(field);
    if (el) {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.focus?.();
    }
  };

  const close = () => { box.hidden = true; box.innerHTML = ""; active = -1; input.setAttribute("aria-expanded", "false"); };

  const render = () => {
    const day = today();
    const found = searchAll(input.value, getData(), day);
    if (!found) return close();
    const parts = [];
    const section = (title, rows) => {
      if (rows.length) parts.push(`<div class="gs-head">${title}</div>` + rows.join(""));
    };
    section("Үйлчлүүлэгч", found.customers.map((c) =>
      `<button type="button" class="gs-row" data-view="customers" data-field="cusSearch" data-value="${esc(c.phone || c.full_name)}">
        <b>${esc(c.full_name || "—")}${c.is_vip ? ' <span class="gs-tag">VIP</span>' : ""}</b><span>${esc(c.phone || "")}</span></button>`));
    section("Захиалга", found.bookings.map((b) => {
      const isToday = b.booked_date === day;
      const when = isToday ? "Өнөөдөр " + esc(b.booked_time || "") : esc(b.booked_date || "") + " " + esc(b.booked_time || "");
      return `<button type="button" class="gs-row" data-view="bookings" ${isToday ? `data-field="todaySearch" data-value="${esc(b.ref || b.phone || b.customer_name)}"` : ""}>
        <b>${esc(b.customer_name || "—")} · ${esc(b.service || "")}</b><span>${when} · ${esc(STATUS_MN[b.status] || b.status || "")}${b.ref ? " · " + esc(b.ref) : ""}</span></button>`;
    }));
    section("Багц", found.packages.map((c) =>
      `<button type="button" class="gs-row" data-view="packages" data-field="cpkSearch" data-value="${esc(c.__customer)}">
        <b>${esc(c.__customer)} · ${esc(c.__label)}</b><span>${c.status === "active" ? "Идэвхтэй" : "Дууссан"}${c.__left == null ? "" : " · " + c.__left + " удаа үлдсэн"}</span></button>`));
    section("Сүүлийн төлбөр", found.sales.map((s) =>
      `<button type="button" class="gs-row" data-view="reports">
        <b>${esc(s.customer_name || "—")} · ${money(s.total)}</b><span>${esc(s.sale_date || "")} · ${esc(s.services || "")}</span></button>`));
    box.innerHTML = parts.length ? parts.join("") : '<div class="gs-empty">Олдсонгүй. Нэр, 8 оронтой утас эсвэл захиалгын дугаараар хайна уу.</div>';
    box.hidden = false;
    active = -1;
    input.setAttribute("aria-expanded", "true");
  };

  const rows = () => [...box.querySelectorAll(".gs-row")];
  const mark = () => rows().forEach((row, i) => row.classList.toggle("on", i === active));

  input.addEventListener("input", render);
  input.addEventListener("focus", () => { if (input.value.trim().length >= 2) render(); });
  input.addEventListener("keydown", (e) => {
    const list = rows();
    if (e.key === "ArrowDown" && list.length) { e.preventDefault(); active = (active + 1) % list.length; mark(); }
    else if (e.key === "ArrowUp" && list.length) { e.preventDefault(); active = (active - 1 + list.length) % list.length; mark(); }
    else if (e.key === "Enter" && list.length) { e.preventDefault(); (list[active] || list[0]).click(); }
    else if (e.key === "Escape") { close(); input.blur(); }
  });
  box.addEventListener("click", (e) => {
    const row = e.target.closest(".gs-row");
    if (row) open(row.dataset.view, row.dataset.field, row.dataset.value || "");
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".global-search")) close(); });
  /* "/" anywhere outside a field jumps to the search box */
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    input.focus();
  });
}
