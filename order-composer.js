/* ══════════════════════════════════════════════════════════════
   Үйлчилгээ, багц бүртгэх — one form for the reception desk.

   Customer → services (any mix, any quantity, any unit price, one or
   more people) → package or one-off → total, discount and its reason →
   payment in full, in part or as a deposit. The database function
   order_create() checks the same sums and writes the order, its lines,
   the package balance and the sales row in one go; order_pay() takes
   the rest later. orderTotals() below is the page's copy of that sum.
   ══════════════════════════════════════════════════════════════ */

import { customerPicker } from "./customer-picker.js";
import { matchesName } from "./name-search.js";

export const PAY_METHODS = [["cash", "Бэлэн"], ["khan", "Хаан"], ["golomt", "Голомт"], ["invoice", "Нэхэмжлэх"], ["barter", "Бартер"]];
const int = (v) => { const n = Math.round(Number(String(v ?? "").replace(/[^\d.-]/g, ""))); return Number.isFinite(n) ? n : 0; };

/* pure: the same arithmetic as private.order_create() */
export function orderTotals({ lines = [], people = 1, override = "", dType = "percent", dValue = 0, payment = {} } = {}) {
  const p = Math.max(1, int(people) || 1);
  const rows = lines.map((l) => ({ ...l, units: Math.max(0, int(l.units)), unit_price: Math.max(0, int(l.unit_price)) }))
    .map((l) => ({ ...l, line_total: l.units * l.unit_price * p }));
  const subtotal = rows.reduce((s, l) => s + l.line_total, 0);
  const base = override === "" || override == null ? subtotal : Math.max(0, int(override));
  const value = Math.max(0, Number(dValue) || 0);
  const discount = Math.min(base, dType === "percent" ? Math.round((base * Math.min(100, value)) / 100) : Math.round(value));
  const total = base - discount;
  const paid = PAY_METHODS.reduce((s, [k]) => s + Math.max(0, int(payment[k])), 0);
  return { rows, people: p, subtotal, base, discount, total, paid, balance: total - paid,
    needsReason: discount > 0 || base < subtotal, overpaid: paid > total };
}

export const MEMBERSHIP_FEE = 100000; // same as private.membership_fee()
const fmt = (n) => "₮" + Number(n || 0).toLocaleString("en-US");

export function setupOrderComposer({ sb, isAdmin, employee, getServices, getPackages, getCustomers, alert, confirm, onSaved }) {
  const $ = (id) => document.getElementById(id);
  const mk = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
  const state = { lines: [], customer: null, request: crypto.randomUUID(), orders: [], filter: "", members: new Map(), memberFee: MEMBERSHIP_FEE };
  const digits = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length === 11 && d.startsWith("976") ? d.slice(3) : d; };

  /* Гишүүнчлэл: 100 000₮ once, then a member's services are 0₮ (the database does the same in order_create). */
  function currentCustomer() {
    if (state.customer?.id) return state.customer;
    const phone = digits($("ocPhone").value);
    return phone.length === 8 ? getCustomers().find((c) => digits(c.phone) === phone) || null : null;
  }
  const membership = () => { const c = currentCustomer(); return c ? state.members.get(Number(c.id)) || null : null; };
  const memberFree = () => !!membership() && (Number($("ocPeople").value) || 1) === 1 && $("ocPayer").value !== "organization";
  async function loadMembers() {
    const { data, error } = await sb.from("customer_memberships").select("id, customer_id, customer_name, phone, paid_on, fee").eq("status", "active");
    state.membersReady = !error;
    state.members = new Map((error ? [] : data || []).map((m) => [Number(m.customer_id), m]));
    renderLines();
  }
  function renderMember() {
    const box = $("ocMemberBox"); if (!box) return;
    const c = currentCustomer(), m = membership(), note = $("ocMemberNote"), join = $("ocMemberJoin");
    box.classList.toggle("on", !!m);
    if (m) note.textContent = memberFree() ? `★ Гишүүн (${m.paid_on}-нд ${fmt(m.fee)} төлсөн) — сонгосон үйлчилгээ үнэгүй.` : `★ Гишүүн — гэхдээ олон хүн / байгууллагын захиалга энгийн үнээр бодогдоно.`;
    else note.textContent = c ? `Гишүүн биш. Нэг удаа ${fmt(state.memberFee)} төлбөл цаашид үйлчилгээ үнэгүй.` : `Гишүүнчлэл: нэг удаа ${fmt(state.memberFee)} төлсөн үйлчлүүлэгчид үйлчилгээ үнэгүй. Үйлчлүүлэгчээ сонгоно уу.`;
    join.hidden = !!m || !state.membersReady; $("ocMemberMethod").hidden = join.hidden;
    join.disabled = !c && !($("ocCustomer").value.trim() && digits($("ocPhone").value).length === 8);
    join.textContent = `Гишүүн болгох · ${fmt(state.memberFee)}`;
  }
  async function joinMembership() {
    const person = employee();
    if (!isAdmin() && !person) return alert("Бүртгэх ажилтны нэрээ сонгоно уу.");
    const c = currentCustomer(), name = c?.full_name || $("ocCustomer").value.trim(), phone = c?.phone || $("ocPhone").value.trim();
    if (!c && (!name || digits(phone).length !== 8)) return alert("Гишүүн болох үйлчлүүлэгчийн нэр, утсыг оруулна уу.");
    const method = $("ocMemberMethod").value, label = PAY_METHODS.find(([k]) => k === method)?.[1] || method;
    if (!(await confirm(`${name}-ийг гишүүн болгох уу? ${fmt(state.memberFee)} ${label}-ээр авна. Цаашид түүний үйлчилгээ үнэгүй болно.`))) return;
    const button = $("ocMemberJoin"); button.disabled = true; $("ocMemberStatus").textContent = "Хадгалж байна…";
    state.memberRequest ||= crypto.randomUUID();
    const { data, error } = await sb.rpc("membership_join", { p: { request_id: state.memberRequest, customer_id: c?.id || null, customer_name: name, phone,
      staff_id: person?.id || null, payment: { [method]: state.memberFee } } });
    button.disabled = false;
    if (error) { $("ocMemberStatus").textContent = "Хадгалж чадсангүй: " + error.message; return; }
    state.memberRequest = null;
    state.members.set(Number(data.customer_id), data);
    if (!state.customer) state.customer = { id: data.customer_id, full_name: data.customer_name, phone: data.phone };
    $("ocMemberStatus").textContent = `${data.customer_name} гишүүн боллоо · ${fmt(data.fee)} төлсөн.`;
    renderLines(); onSaved?.(data);
  }

  const services = () => getServices().filter((s) => s.active && !s.archived_at && s.category !== "legacy-import" && s.category !== "web");
  const priced = (s) => Number(s.price || 0);

  function totals() {
    const payment = Object.fromEntries(PAY_METHODS.map(([k]) => [k, $("ocPay_" + k).value]));
    const free = memberFree();
    return orderTotals({ lines: free ? state.lines.map((l) => ({ ...l, unit_price: 0 })) : state.lines, people: $("ocPeople").value,
      override: free ? "" : $("ocOverride").value.trim(), dType: $("ocDiscountType").value, dValue: free ? 0 : $("ocDiscountValue").value, payment: free ? {} : payment });
  }

  function addService(service, units = 1, price = null) {
    const line = state.lines.find((l) => Number(l.service_id) === Number(service.id));
    if (line) line.units = int(line.units) + units;
    else state.lines.push({ service_id: service.id, name: service.name, units, unit_price: price ?? priced(service) });
    renderLines();
  }

  function renderPicker() {
    const host = $("ocServices"), q = $("ocServiceSearch").value.trim();
    host.replaceChildren();
    const groups = new Map();
    for (const s of services().filter((s) => !q || matchesName(s.name, q))) {
      const key = s.parent_id ? (getServices().find((p) => Number(p.id) === Number(s.parent_id))?.name || "Бусад") : (s.category || "Бусад");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    for (const [name, list] of groups) {
      const group = mk("div", "oc-group"); group.append(mk("div", "oc-group-name", name));
      const chips = mk("div", "oc-chips");
      for (const s of list) {
        const b = mk("button", "chip-btn", `${s.name} · ${fmt(s.price)}`); b.type = "button";
        b.onclick = () => addService(s);
        chips.append(b);
      }
      group.append(chips); host.append(group);
    }
    if (!groups.size) host.append(mk("p", "page-sub", "Үйлчилгээ олдсонгүй."));
  }

  function renderLines() {
    const body = $("ocLines"); body.replaceChildren();
    const t = totals(), free = memberFree();
    state.lines.forEach((line, i) => {
      const tr = document.createElement("tr");
      tr.append(mk("td", "t-strong", line.name));
      const qtyCell = mk("td"), qty = document.createElement("div"); qty.className = "oc-qty";
      const minus = mk("button", "btn-sm ghost", "−"), plus = mk("button", "btn-sm ghost", "+"), input = document.createElement("input");
      minus.type = plus.type = "button"; input.type = "number"; input.min = "1"; input.max = "1000"; input.className = "ctl sm"; input.value = line.units;
      input.setAttribute("aria-label", `${line.name} тоо`);
      minus.onclick = () => { line.units = Math.max(1, int(line.units) - 1); renderLines(); };
      plus.onclick = () => { line.units = Math.min(1000, int(line.units) + 1); renderLines(); };
      input.onchange = () => { line.units = Math.min(1000, Math.max(1, int(input.value))); renderLines(); };
      qty.append(minus, input, plus); qtyCell.append(qty); tr.append(qtyCell);
      const priceCell = mk("td"), price = document.createElement("input");
      price.type = "number"; price.min = "0"; price.step = "1000"; price.className = "ctl sm"; price.value = free ? 0 : line.unit_price; price.disabled = free;
      price.setAttribute("aria-label", `${line.name} нэгж үнэ`);
      price.onchange = () => { line.unit_price = Math.max(0, int(price.value)); renderLines(); };
      priceCell.append(price); tr.append(priceCell);
      tr.append(mk("td", "t-mono", fmt(t.rows[i]?.line_total)));
      const rm = mk("button", "btn-sm ghost", "×"); rm.type = "button"; rm.title = "Хасах";
      rm.onclick = () => { state.lines.splice(i, 1); renderLines(); };
      const rmCell = mk("td"); rmCell.append(rm); tr.append(rmCell);
      body.append(tr);
    });
    if (!state.lines.length) { const tr = document.createElement("tr"), td = mk("td", "", "Дээрээс үйлчилгээ дарж нэмнэ үү."); td.colSpan = 5; tr.append(td); body.append(tr); }
    renderSummary();
  }

  function renderSummary() {
    const t = totals(), pkg = $("ocKind").value === "package";
    renderMember();
    const free = memberFree();
    $("ocPriceBlock").hidden = free; $("ocPayModeField").hidden = free;
    $("ocFullMethodField").hidden = free || $("ocPayMode").value !== "full";
    $("ocSplit").hidden = free || $("ocPayMode").value !== "split";
    $("ocPeopleNote").textContent = t.people > 1 ? `${t.people} хүн · үнэ, эрх ${t.people} дахин тооцогдоно` : "";
    $("ocSubtotal").textContent = fmt(t.subtotal);
    $("ocDiscountShow").textContent = t.discount ? "−" + fmt(t.discount) : "₮0";
    $("ocTotal").textContent = fmt(t.total);
    $("ocPaid").textContent = fmt(t.paid);
    $("ocBalance").textContent = fmt(Math.max(0, t.balance));
    $("ocBalance").closest(".oc-sum").classList.toggle("due", t.balance > 0);
    $("ocReasonField").hidden = !t.needsReason;
    $("ocPkgNameField").hidden = !pkg;
    if (t.overpaid) $("ocSaveStatus").textContent = "Төлж буй дүн нийт дүнгээс их байна.";
    else if (/нийт дүнгээс их/.test($("ocSaveStatus").textContent)) $("ocSaveStatus").textContent = "";
    const units = t.rows.reduce((s, l) => s + l.units * t.people, 0);
    $("ocSave").textContent = (pkg ? `Багц бүртгэх (${units} эрх)` : "Бүртгэх") + (memberFree() ? " · гишүүн, үнэгүй" : "");
  }

  function setPayMode(mode) {
    const t = totals();
    for (const [k] of PAY_METHODS) if (mode !== "split") $("ocPay_" + k).value = "";
    if (mode === "full") $("ocPay_" + $("ocFullMethod").value).value = t.total || "";
    $("ocFullMethodField").hidden = mode !== "full";
    $("ocSplit").hidden = mode !== "split";
    renderSummary();
  }

  function applyTemplate() {
    const pkg = getPackages().find((p) => String(p.id) === $("ocTemplate").value);
    if (!pkg) return;
    state.lines = [];
    for (const u of pkg.service_units || []) {
      const s = getServices().find((x) => Number(x.id) === Number(u.service_id));
      if (s) state.lines.push({ service_id: s.id, name: s.name, units: Number(u.units) || 1, unit_price: priced(s) });
    }
    $("ocKind").value = "package";
    $("ocPkgName").value = pkg.name;
    renderLines();
    // a ready package keeps its own price
    const sub = totals().subtotal;
    $("ocOverride").value = Number(pkg.price) && Number(pkg.price) !== sub ? String(pkg.price) : "";
    if ($("ocOverride").value && !$("ocReason").value) $("ocReason").value = "Бэлэн багцын үнэ";
    renderSummary();
  }

  function reset() {
    state.lines = []; state.customer = null; state.request = crypto.randomUUID(); state.memberRequest = null; $("ocMemberStatus").textContent = "";
    ["ocCustomer", "ocPhone", "ocOverride", "ocDiscountValue", "ocReason", "ocNote", "ocPkgName", "ocOrg"].forEach((id) => { $(id).value = ""; });
    $("ocPeople").value = "1"; $("ocKind").value = "single"; $("ocTemplate").value = ""; $("ocPayer").value = "person"; $("ocOrgField").hidden = true;
    $("ocPayMode").value = "full"; setPayMode("full");
    renderLines();
  }

  async function save() {
    const t = totals(), button = $("ocSave"), pkg = $("ocKind").value === "package";
    const person = employee();
    if (!isAdmin() && !person) return alert("Бүртгэх ажилтны нэрээ сонгоно уу.");
    const name = $("ocCustomer").value.trim(), phone = $("ocPhone").value.trim();
    if (!state.customer && !name) return alert("Үйлчлүүлэгчийн нэрийг оруулна уу.");
    if (pkg && !state.customer && phone.replace(/\D/g, "").length < 8) return alert("Багц авах үйлчлүүлэгчийн утсыг оруулна уу.");
    if (!state.lines.length) return alert("Нэг ч үйлчилгээ сонгоогүй байна.");
    const free = memberFree();
    if (!free && t.needsReason && !$("ocReason").value.trim()) { $("ocReason").focus(); return alert("Хөнгөлөлт, үнийн өөрчлөлтийн шалтгааныг бичнэ үү."); }
    if (t.overpaid) return alert("Төлж буй дүн нийт дүнгээс их байна.");
    if ($("ocPayer").value === "organization" && !$("ocOrg").value.trim()) return alert("Байгууллагын нэрийг оруулна уу.");
    if (t.balance > 0 && !(await confirm(`${fmt(t.balance)} үлдэгдэлтэй хадгалах уу? Үлдэгдлийг дараа «Үлдэгдэл төлөх»-өөс авна.`))) return;
    const payment = free ? {} : Object.fromEntries(PAY_METHODS.map(([k]) => [k, int($("ocPay_" + k).value)]).filter(([, v]) => v > 0));
    button.disabled = true; $("ocSaveStatus").textContent = "Хадгалж байна…";
    try {
      const { data, error } = await sb.rpc("order_create", { p: {
        request_id: state.request, kind: pkg ? "package" : "single",
        customer_id: state.customer?.id || null, customer_name: state.customer?.full_name || name, phone: state.customer?.phone || phone,
        people: t.people, package_id: Number($("ocTemplate").value) || null, package_name: pkg ? $("ocPkgName").value.trim() || null : null,
        lines: state.lines.map((l) => ({ service_id: l.service_id, units: int(l.units), unit_price: int(l.unit_price) })),
        total_override: $("ocOverride").value.trim() === "" ? null : int($("ocOverride").value),
        discount_type: $("ocDiscountType").value, discount_value: Number($("ocDiscountValue").value) || 0,
        discount_reason: $("ocReason").value.trim() || null, payment,
        payer_type: $("ocPayer").value, organization: $("ocOrg").value.trim() || null,
        sale_date: $("ocDate").value || null, staff_id: person?.id || null, note: $("ocNote").value.trim() || null,
      } });
      if (error) throw error;
      state.orders = [data, ...state.orders.filter((o) => o.id !== data.id)];
      reset(); renderOrders(); onSaved?.(data);
      $("ocSaveStatus").textContent = `Хадгалагдлаа · ${data.ref} · нийт ${fmt(data.total)}, төлсөн ${fmt(data.paid)}${data.balance > 0 ? ", үлдэгдэл " + fmt(data.balance) : ""}.`;
    } catch (error) {
      $("ocSaveStatus").textContent = "Хадгалж чадсангүй: " + (error.message || error);
    } finally { button.disabled = false; }
  }

  async function loadOrders() {
    const { data, error } = await sb.from("orders").select("*, order_lines(*), order_payments(*)").order("created_at", { ascending: false }).limit(300);
    if (error) { $("ocOrdersStatus").textContent = /does not exist|schema cache/i.test(error.message) ? "Захиалгын хүснэгт үүсээгүй байна. Migration-ийг ажиллуулна уу." : "Уншиж чадсангүй: " + error.message; return; }
    state.orders = (data || []).map((o) => {
      const paid = (o.order_payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
      return { ...o, lines: o.order_lines || [], payments: o.order_payments || [], paid, balance: Number(o.total) - paid };
    });
    $("ocOrdersStatus").textContent = "";
    // Older balances: packages sold before this form and the service receivable ledger.
    const other = await sb.rpc("open_balances");
    loadOrganizations();
    state.other = other.error ? [] : (other.data || []).map((x) => ({ ...x, status: "open", sale_date: x.date, total: Number(x.total || 0), paid: Number(x.paid || 0), balance: Number(x.balance || 0), lines: [], payments: x.payments || [] }));
    renderOrders();
  }

  // Usage and money per organization: bookings, people, orders and receivables.
  async function loadOrganizations() {
    const body = $("ocOrgs"); if (!body) return;
    const { data, error } = await sb.rpc("organization_summary", {});
    body.replaceChildren();
    const rows = error ? [] : data || [];
    $("ocOrgSub").textContent = error ? "Байгууллагын тооцоо уншигдсангүй (migration шалгана уу)." : rows.length ? `${rows.length} байгууллага` : "";
    for (const o of rows) {
      const tr = document.createElement("tr");
      tr.append(mk("td", "t-strong", o.organization), mk("td", "", [o.contact, o.phone].filter(Boolean).join(" · ") || "—"),
        mk("td", "t-mono", `${o.bookings}${o.waiting ? ` (${o.waiting} хүлээгдэж буй)` : ""}${o.orders ? ` · ${o.orders} тооцоо` : ""}`),
        mk("td", "t-mono", String(o.people)), mk("td", "t-mono", o.next_date || "—"),
        mk("td", "t-mono", fmt(o.total)), mk("td", "t-mono", fmt(o.paid)), mk("td", "t-mono" + (o.balance > 0 ? " oc-due" : ""), fmt(o.balance)));
      body.append(tr);
    }
    if (!rows.length) { const tr = document.createElement("tr"), td = mk("td", "", "Байгууллагын захиалга алга."); td.colSpan = 8; tr.append(td); body.append(tr); }
  }

  function renderOrders() {
    const body = $("ocOrders"); body.replaceChildren();
    const q = state.filter, onlyDue = $("ocOnlyDue").checked;
    const all = [...state.orders, ...(state.other || [])].sort((a, b) => String(b.sale_date || "").localeCompare(String(a.sale_date || "")));
    const rows = all.filter((o) => o.status !== "cancelled" && (!onlyDue || o.balance > 0)
      && (!q || matchesName(o.customer_name, q) || String(o.phone || "").includes(q.replace(/\D/g, "") || "~") || String(o.ref).toLowerCase().includes(q.toLowerCase())));
    const due = all.filter((o) => o.status !== "cancelled" && o.balance > 0);
    $("ocDueTotal").textContent = due.length ? `Нийт авлага: ${fmt(due.reduce((s, o) => s + o.balance, 0))} · ${due.length} бүртгэл` : "Авлага алга";
    for (const o of rows.slice(0, 100)) {
      const tr = document.createElement("tr");
      tr.append(mk("td", "t-mono", `${o.sale_date}\n${o.ref}`));
      const who = mk("td"); who.append(mk("div", "t-strong", o.customer_name), mk("div", "page-sub", [o.phone, o.payer_type === "organization" ? "Байгууллага: " + (o.organization || "") : ""].filter(Boolean).join(" · ")));
      tr.append(who);
      tr.append(mk("td", "", o.label || ((o.kind === "package" ? "Багц: " : "") + (o.lines || []).map((l) => `${l.service_name} ×${l.units}`).join(", ") + (o.people > 1 ? ` · ${o.people} хүн` : ""))));
      tr.append(mk("td", "t-mono", fmt(o.total) + (o.discount_amount > 0 ? `\nхөнг. ${fmt(o.discount_amount)}` : "")));
      tr.append(mk("td", "t-mono", fmt(o.paid)));
      const bal = mk("td", "t-mono" + (o.balance > 0 ? " oc-due" : ""), fmt(o.balance)); tr.append(bal);
      const act = mk("td");
      if (o.balance > 0 && o.kind !== "receivable") { const b = mk("button", "btn-sm primary", "Үлдэгдэл төлөх"); b.type = "button"; b.onclick = () => openPay(o); act.append(b); }
      if (o.kind === "receivable") act.append(mk("div", "page-sub", "Захиалгын «Төлбөр» хэсгээс авна"));
      const h = mk("button", "btn-sm ghost", "Түүх"); h.type = "button";
      h.onclick = () => alert(o.payments.length ? o.payments.map((p) => `${p.paid_on} · ${fmt(p.amount)} · ${PAY_METHODS.filter(([k]) => Number(p[k])).map(([k, l]) => l).join("+")} · ${p.staff_name || ""}`).join("\n") : "Төлбөр бүртгэгдээгүй.");
      act.append(h); tr.append(act);
      body.append(tr);
    }
    if (!rows.length) { const tr = document.createElement("tr"), td = mk("td", "", onlyDue ? "Үлдэгдэлтэй бүртгэл алга." : "Бүртгэл алга."); td.colSpan = 7; tr.append(td); body.append(tr); }
  }

  function openPay(order) {
    const panel = $("ocPayPanel"); panel.hidden = false;
    $("ocPayTitle").textContent = `${order.customer_name} · ${order.ref} · үлдэгдэл ${fmt(order.balance)}`;
    PAY_METHODS.forEach(([k]) => { $("ocRest_" + k).value = ""; });
    $("ocRest_cash").value = order.balance;
    $("ocRestStatus").textContent = "";
    const request = crypto.randomUUID();
    $("ocRestSave").onclick = async () => {
      const person = employee();
      if (!isAdmin() && !person) return alert("Бүртгэх ажилтны нэрээ сонгоно уу.");
      const payment = Object.fromEntries(PAY_METHODS.map(([k]) => [k, int($("ocRest_" + k).value)]).filter(([, v]) => v > 0));
      const sum = Object.values(payment).reduce((s, v) => s + v, 0);
      if (!sum) return alert("Төлөх дүнгээ оруулна уу.");
      if (sum > order.balance) return alert(`Үлдэгдэл ${fmt(order.balance)}-өөс их төлж болохгүй.`);
      $("ocRestSave").disabled = true;
      if (order.kind === "contract") {
        // Older package: the package checkout takes one method per payment, so one call per method.
        const note = $("ocRestNote").value.trim() || null;
        let paidNow = 0;
        for (const [method, amount] of Object.entries(payment)) {
          const { error } = await sb.rpc("package_checkout", { p: { action: "pay", request_id: `${request.slice(0, 35)}${PAY_METHODS.findIndex(([k]) => k === method)}`, contract_id: order.id, amount, payment_method: method, staff_id: person?.id || null, note } });
          if (error) { $("ocRestSave").disabled = false; $("ocRestStatus").textContent = (paidNow ? `${fmt(paidNow)} бүртгэгдсэн. ` : "") + "Хадгалж чадсангүй: " + error.message; await loadOrders(); return; }
          paidNow += amount;
        }
        $("ocRestSave").disabled = false;
        panel.hidden = true; await loadOrders(); onSaved?.(order);
        return;
      }
      const { data, error } = await sb.rpc("order_pay", { p: { request_id: request, order_id: order.id, payment, staff_id: person?.id || null, note: $("ocRestNote").value.trim() || null } });
      $("ocRestSave").disabled = false;
      if (error) { $("ocRestStatus").textContent = "Хадгалж чадсангүй: " + error.message; return; }
      state.orders = state.orders.map((o) => o.id === data.id ? data : o);
      panel.hidden = true; renderOrders(); onSaved?.(data);
    };
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function render() {
    if (!$("ocDate").value) $("ocDate").value = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" }).format(new Date());
    $("ocDate").max = isAdmin() ? "" : $("ocDate").value;
    const sel = $("ocTemplate"), keep = sel.value;
    sel.replaceChildren(new Option("— Өөрөө бүрдүүлэх —", ""), ...getPackages().filter((p) => (p.service_units || []).length && p.active !== false)
      .map((p) => new Option(`${p.name} · ${fmt(p.price)}`, String(p.id))));
    sel.value = keep;
    renderPicker(); renderLines();
    loadMembers();
  }

  // wiring
  customerPicker($("ocCustomer"), getCustomers, (c) => { state.customer = c?.id ? c : null; if (c) $("ocPhone").value = c.phone || ""; renderLines(); });
  $("ocPhone").addEventListener("input", () => { if (state.customer && digits(state.customer.phone) !== digits($("ocPhone").value)) state.customer = null; renderLines(); });
  $("ocCustomer").addEventListener("input", renderMember);
  $("ocMemberJoin").addEventListener("click", joinMembership);
  $("ocServiceSearch").addEventListener("input", renderPicker);
  ["ocPeople", "ocOverride", "ocDiscountType", "ocDiscountValue", "ocKind"].forEach((id) => $(id).addEventListener("input", renderLines));
  $("ocKind").addEventListener("change", renderLines);
  PAY_METHODS.forEach(([k]) => $("ocPay_" + k).addEventListener("input", renderSummary));
  $("ocPayMode").addEventListener("change", () => setPayMode($("ocPayMode").value));
  $("ocFullMethod").addEventListener("change", () => setPayMode("full"));
  $("ocTemplate").addEventListener("change", applyTemplate);
  $("ocPayer").addEventListener("change", () => { $("ocOrgField").hidden = $("ocPayer").value !== "organization"; renderLines(); });
  $("ocSave").addEventListener("click", save);
  $("ocReset").addEventListener("click", reset);
  $("ocOrderSearch").addEventListener("input", () => { state.filter = $("ocOrderSearch").value.trim(); renderOrders(); });
  $("ocOnlyDue").addEventListener("change", renderOrders);
  $("ocRestCancel").addEventListener("click", () => { $("ocPayPanel").hidden = true; });
  // keep "full" in step with the total while it is the chosen mode
  const syncFull = () => { if ($("ocPayMode").value === "full") { const t = totals(); PAY_METHODS.forEach(([k]) => { $("ocPay_" + k).value = ""; }); $("ocPay_" + $("ocFullMethod").value).value = t.total || ""; renderSummary(); } };
  ["ocPeople", "ocOverride", "ocDiscountType", "ocDiscountValue"].forEach((id) => $(id).addEventListener("input", syncFull));
  const linesObserver = new MutationObserver(syncFull); linesObserver.observe($("ocLines"), { childList: true });
  setPayMode("full");

  return { render, loadOrders, reset, loadMembers, prefill(customer) { if (customer) { state.customer = customer.id ? customer : null; $("ocCustomer").value = customer.full_name || ""; $("ocPhone").value = customer.phone || ""; renderLines(); } } };
}
