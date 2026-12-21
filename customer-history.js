// Customer page: everything about one person on one screen — visits, services,
// packages (used / left), money paid, what is still owed and the next booking.
// Data comes from the customer_history RPC, which reads every year and every
// staff member's records, so old visits no longer look deleted.

const money = (n) => "₮" + Number(n || 0).toLocaleString("en-US");
const STATUS = { pending: "Хүлээгдэж буй", confirmed: "Баталгаажсан", done: "Дууссан", cancelled: "Цуцалсан" };
const MATCH = { id: "", phone: "", name: "нэрээр олсон" };

export function fmtDay(value) {
  if (!value) return "—";
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.replace(/-/g, ".") : s;
}

// One timeline from sales, bookings and package uses, newest first.
export function historyTimeline(h) {
  const rows = [];
  for (const s of h?.sales || []) {
    rows.push({ date: s.date, kind: "sale", title: s.services || "Үйлчилгээ", amount: Number(s.total || 0),
      detail: [s.therapist, s.note].filter(Boolean).join(" · "), match: s.matched_by });
  }
  for (const b of h?.bookings || []) {
    if (b.status === "cancelled") continue;
    rows.push({ date: b.date, time: b.time, kind: "booking", title: b.service || b.package || "Захиалга",
      status: b.status, deposit: Number(b.deposit || 0), ref: b.ref, source: b.source, match: b.matched_by });
  }
  return rows.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.time || "").localeCompare(String(a.time || "")));
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = String(text);
  return node;
}

function stat(label, value, cls = "") {
  const box = el("div", "ch-stat " + cls);
  box.append(el("div", "ch-stat-label", label), el("div", "ch-stat-value", value));
  return box;
}

function section(title) {
  const wrap = el("div", "ch-section");
  wrap.append(el("div", "ch-section-title", title));
  return wrap;
}

export function renderCustomerHistory(host, h, { isAdmin = false, similar = [], onMerge, onNewOrder, onClose } = {}) {
  host.innerHTML = "";
  if (!h?.customer) { host.append(el("div", "empty", "Мэдээлэл олдсонгүй.")); return; }
  const c = h.customer, sum = h.summary || {};

  const head = el("div", "panel-head");
  const title = el("div", "panel-title", c.full_name || "Үйлчлүүлэгч");
  if (c.is_vip) title.append(" ", el("span", "vip-badge", "VIP"));
  const actions = el("div", "ch-actions");
  if (onNewOrder) { const b = el("button", "btn-sm primary", "+ Үйлчилгээ / багц"); b.addEventListener("click", () => onNewOrder(c)); actions.append(b); }
  if (onClose) { const b = el("button", "btn-sm ghost", "✕ Хаах"); b.addEventListener("click", onClose); actions.append(b); }
  head.append(title, actions);
  host.append(head);
  host.append(el("div", "page-sub", [c.phone, c.email].filter(Boolean).join(" · ") || "Утасгүй"));
  if (c.notes) host.append(el("div", "ch-note", c.notes));

  const stats = el("div", "ch-stats");
  stats.append(
    stat("Үйлчлүүлсэн", `${sum.visits || 0} удаа`),
    stat("Сүүлд ирсэн", fmtDay(sum.last_visit)),
    stat("Анх ирсэн", fmtDay(sum.first_visit)),
    stat("Нийт төлсөн", money(sum.paid)),
    stat("Үлдэгдэл төлбөр", money(sum.balance), Number(sum.balance) > 0 ? "warn" : "ok"),
    stat("Дараагийн захиалга", sum.next ? `${fmtDay(sum.next.date)} ${sum.next.time || ""} · ${sum.next.service || ""}`.trim() : "Байхгүй"),
  );
  host.append(stats);

  if ((sum.services || []).length) {
    const s = section("Авсан үйлчилгээ");
    const chips = el("div", "ch-chips");
    sum.services.forEach((x) => chips.append(el("span", "ch-chip", `${x.service} × ${x.count}`)));
    s.append(chips); host.append(s);
  }

  const pk = section(`Багц (${(h.contracts || []).length})`);
  if (!(h.contracts || []).length) pk.append(el("div", "empty", "Багц аваагүй."));
  for (const k of h.contracts || []) {
    const card = el("div", "ch-pack");
    const top = el("div", "ch-pack-top");
    top.append(el("strong", "", k.package), el("span", "t-mono", `${fmtDay(k.purchased_on)}${k.expires_on ? " → " + fmtDay(k.expires_on) : ""}`));
    card.append(top);
    const total = Number(k.total_units || 0), used = Number(k.used_units || 0);
    const bar = el("div", "ch-bar"); const fill = el("span"); fill.style.width = total ? Math.min(100, used / total * 100) + "%" : "0"; bar.append(fill);
    card.append(bar, el("div", "ch-pack-line", `Ашигласан ${used} · Үлдсэн ${k.left_units} / ${total} эрх`));
    if ((k.used_by_service || []).length) card.append(el("div", "ch-pack-sub", k.used_by_service.map((x) => `${x.service}: ${x.used}`).join(" · ")));
    if (k.agreed_price != null) card.append(el("div", "ch-pack-sub", `Үнэ ${money(k.agreed_price)} · Төлсөн ${money(k.paid)}${Number(k.balance) > 0 ? " · Үлдэгдэл " + money(k.balance) : ""}`));
    if (k.matched_by === "name") card.append(el("div", "ch-match", "нэрээр олсон"));
    pk.append(card);
  }
  host.append(pk);

  const owed = [...(h.orders || []).filter((o) => Number(o.balance) > 0).map((o) => ({ label: `${o.ref} · ${fmtDay(o.date)}`, total: o.total, paid: o.paid, balance: o.balance })),
    ...(h.receivables || []).map((r) => ({ label: `${r.booking_ref} · ${fmtDay(r.date)}`, total: r.amount, paid: Number(r.amount) - Number(r.balance), balance: r.balance }))];
  if (owed.length) {
    const s = section("Төлөгдөөгүй үлдэгдэл");
    owed.forEach((o) => s.append(el("div", "ch-owed", `${o.label} — нийт ${money(o.total)}, төлсөн ${money(o.paid)}, үлдэгдэл ${money(o.balance)}`)));
    host.append(s);
  }

  const tl = section("Бүх түүх");
  const rows = historyTimeline(h);
  if (!rows.length) tl.append(el("div", "empty", "Бүртгэл олдсонгүй."));
  const table = el("table", "tbl ch-table");
  const tb = el("tbody");
  for (const r of rows) {
    const tr = el("tr");
    tr.append(el("td", "t-mono", fmtDay(r.date) + (r.time ? " " + r.time : "")));
    const what = el("td", "", r.title);
    if (r.kind === "booking") what.append(" ", el("span", "pill st-" + (r.status || "pending"), STATUS[r.status] || r.status || ""));
    if (r.source === "web") what.append(" ", el("span", "src-badge src-web", "Вэб"));
    if (r.detail) what.append(el("div", "record-note", r.detail));
    if (MATCH[r.match]) what.append(el("div", "ch-match", MATCH[r.match]));
    tr.append(what);
    tr.append(el("td", "t-mono", r.kind === "sale" ? money(r.amount) : r.deposit ? "Урьдчилгаа " + money(r.deposit) : ""));
    tb.append(tr);
  }
  table.append(tb);
  tl.append(table);
  host.append(tl);

  if (similar.length) {
    const s = section("Ижил нэртэй бусад бүртгэл");
    for (const o of similar) {
      const line = el("div", "ch-owed", `${o.full_name} · ${o.phone || "утасгүй"}`);
      if (isAdmin && onMerge) {
        const b = el("button", "btn-sm ghost", "Энэ рүү нэгтгэх");
        b.addEventListener("click", () => onMerge(c, o));
        line.append(" ", b);
      }
      s.append(line);
    }
    if (!isAdmin) s.append(el("div", "page-sub", "Давхар бол админд хэлж нэгтгүүлнэ үү."));
    host.append(s);
  }
}
