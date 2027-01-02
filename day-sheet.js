/* ══════════════════════════════════════════════════════════════
   °CRYO Mongolia — «Өдрийн бүртгэл»

   The staff's Google Sheet kept a visit as one row: a name, a 1 under
   each device, the therapist's amount, the bank. This screen is that row.
   One person = one row = one save, no time slot and no phone required.

   Where a saved row goes:
   · a walk-in            → one `sales` row (staff could already write it)
   · a booked visit       → pay_visit(): payment + «дууссан» together
   · «Багцаас»            → `package_redemptions`, no money
   Every write carries a key of its own, so pressing save again after a
   lost connection finishes the same row instead of adding a second one.
   ══════════════════════════════════════════════════════════════ */
import { customerPicker } from "./customer-picker.js";
import { nameKey } from "./name-search.js";
import { bookingGroups } from "./booking-groups.js";
import { packageOptions } from "./booking-packages.js";

// slug, sales column, button, table heading — in the order the Sheet has them
export const DEVICES = [
  ["cryocabin", "cryo_cabin", "Cryo Cabin", "Cabin"],
  ["oxypro", "oxy_pro", "Oxy Pro", "Oxy"],
  ["ledpro", "led_pro", "Led Pro", "Led"],
  ["xcryo", "x_cryo", "X Cryo", "X"],
  ["zerobody", "zerobody", "Zerobody", "Zero"],
  ["normatec", "normatec", "Normatec", "Norma"],
  ["oxygen", "oxygen", "Oxygen", "O₂"],
];
export const PAYS = [
  ["golomt", "Голомт"],
  ["khan", "Хаан"],
  ["cash", "Бэлэн"],
  ["invoice", "Нэхэмжлэх"],
  ["barter", "Бартер"],
  ["gift_card", "Gift card"],
  ["internal_amount", "Дотоод"],
];
const OFFS = [0, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70];
const PAY_KEYS = PAYS.map(([key]) => key);
const deviceOf = (slug) => DEVICES.find(([s]) => s === slug);
const money = (n) => "₮" + Number(n || 0).toLocaleString("en-US");
const num = (v) => Number(v) || 0;

/* ── arithmetic, kept apart from the screen so it can be tested ── */

/** What one line costs. A package line is free; an agreed amount wins over a percent. */
export function lineDue(line) {
  if (line.contractId) return 0;
  if (line.due != null) return num(line.due);
  return Math.round((num(line.price) * (100 - num(line.off))) / 100) * num(line.qty);
}
export const lineList = (line) => num(line.price) * num(line.qty);
export const totalDue = (lines) => lines.reduce((sum, line) => sum + lineDue(line), 0);

/** "OxyPro ×1 −50%; LedPro ×2 =200000₮" — readable in reports, and readable back. */
export function servicesText(lines) {
  return lines
    .map((l) => `${l.name} ×${l.qty}` + (l.due != null ? ` =${num(l.due)}₮` : num(l.off) ? ` −${l.off}%` : ""))
    .join("; ");
}
/** The reverse. Returns null when any part is not ours to re-open (free text, renamed service). */
export function parseServices(text, services) {
  const lines = [];
  for (const part of String(text || "").split(";").map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(.+?) ×(\d+)(?: −(\d+)%| =(\d+)₮)?$/);
    const service = m && services.find((s) => s.name === m[1]);
    if (!service) return null;
    lines.push({ serviceId: service.id, name: service.name, slug: service.slug, price: num(service.price), qty: +m[2], off: +(m[3] || 0), due: m[4] ? +m[4] : null });
  }
  return lines.length ? lines : null;
}

/** Take `amount` out of the payment, bank by bank. Returns [taken, rest]. */
export function splitPay(pay, amount) {
  const taken = {}, rest = {};
  let left = amount;
  for (const key of PAY_KEYS) {
    const part = Math.min(left, num(pay[key]));
    taken[key] = part;
    rest[key] = num(pay[key]) - part;
    left -= part;
  }
  return [taken, rest];
}

/** The `sales` columns for a walk-in row. */
export function saleColumns(lines, pay, staff) {
  const out = { services: servicesText(lines), quoted_price: lines.reduce((s, l) => s + lineList(l), 0) };
  for (const [, column] of DEVICES) out[column] = 0;
  let worker = 0;
  for (const line of lines) {
    const device = deviceOf(line.slug);
    if (device) out[device[1]] += num(line.qty);
    else worker += lineDue(line); // the therapist is credited for hands-on work, not for a machine
  }
  for (const key of PAY_KEYS) out[key] = num(pay[key]);
  return { ...out, is_internal: out.internal_amount > 0, staff_id: staff.id, therapist: staff.name, therapist_amount: worker };
}

/** Bottom line of the day: per device, per bank, per person. */
export function dayTotals(sales, uses, services) {
  const devices = Object.fromEntries(DEVICES.map(([slug]) => [slug, 0]));
  const pays = Object.fromEntries(PAY_KEYS.map((key) => [key, 0]));
  const people = new Map();
  let refund = 0;
  for (const s of sales) {
    for (const [slug, column] of DEVICES) devices[slug] += num(s[column]);
    for (const key of PAY_KEYS) pays[key] += num(s[key]);
    refund += num(s.refund);
    if (num(s.therapist_amount)) people.set(s.therapist || "—", (people.get(s.therapist || "—") || 0) + num(s.therapist_amount));
  }
  for (const u of uses) {
    const slug = services.find((s) => Number(s.id) === Number(u.service_id))?.slug;
    if (slug in devices) devices[slug] += num(u.units) || 1;
  }
  return { devices, pays, people: [...people], refund, received: pays.golomt + pays.khan + pays.cash - refund };
}

/* ── screen ─────────────────────────────────────────────────── */
export function mountDaySheet(host, ctx) {
  if (!host) return { render() {} };
  const { cache } = ctx;
  host.innerHTML = `
    <div class="page-head">
      <div><div class="page-title">Өдрийн бүртгэл</div><div class="page-sub">Нэг хүн, нэг мөр. Нэр → үйлчилгээ → төлбөр → Хадгалах</div></div>
      <label class="ds-day">Өдөр <input class="ctl sm" type="date" id="dsDate"></label>
    </div>
    <div id="dsBooked" class="ds-booked" hidden></div>
    <form class="panel ds-form" id="dsForm" autocomplete="off">
      <div class="ds-mode" id="dsMode" hidden></div>
      <div class="ds-who">
        <div class="field ds-name"><label for="dsName">Нэр</label><input class="ctl" id="dsName" maxlength="160"></div>
        <div class="field"><label for="dsPhone">Утас (заавал биш)</label><input class="ctl" id="dsPhone" type="tel" maxlength="30"></div>
        <div class="field"><label for="dsStaff">Үйлчилсэн ажилтан</label><select class="ctl" id="dsStaff"></select></div>
      </div>
      <div id="dsHint" class="ds-hint" hidden></div>
      <div class="ds-pick" id="dsPick" role="group" aria-label="Үйлчилгээ"></div>
      <div id="dsLines"></div>
      <div class="ds-pay" id="dsPay" role="group" aria-label="Төлбөр"></div>
      <div class="ds-split" id="dsSplit" hidden></div>
      <div class="field" id="dsGiftField" hidden><label for="dsGift">Аль gift card-аас</label><select class="ctl" id="dsGift"></select></div>
      <div class="ds-end">
        <input class="ctl" id="dsNote" maxlength="500" placeholder="Тэмдэглэл" aria-label="Тэмдэглэл">
        <strong id="dsTotal"></strong>
        <button class="btn-sm ghost" type="button" id="dsClear">Цэвэрлэх</button>
        <button class="btn-sm primary" type="submit" id="dsSave">Хадгалах</button>
      </div>
      <p id="dsStatus" class="ds-status" role="status" aria-live="polite"></p>
    </form>
    <div class="panel ds-list"><div class="tbl-wrap"><table class="tbl ds-table">
      <thead id="dsHead"></thead>
      <tbody id="dsBody"></tbody><tfoot id="dsFoot"></tfoot></table></div>
      <p class="page-sub" id="dsPeople"></p></div>`;
  const $ = (id) => host.querySelector("#" + id);
  const el = (tag, text = "", cls = "") => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; return n; };
  const button = (text, cls, run) => { const b = el("button", text, cls); b.type = "button"; b.onclick = run; return b; };

  let row, busy = false, gifts = null, loadedDay = "";
  const day = () => $("dsDate").value || ctx.today();
  const canWrite = () => ctx.isAdmin() || day() === ctx.today();
  const services = () => cache.services.filter((s) => s.active && s.category !== "legacy-import" && !s.archived_at && num(s.price) > 0);
  const staffList = () => cache.staff.filter((s) => s.active);
  const say = (text, tone = "") => { $("dsStatus").textContent = text; $("dsStatus").dataset.tone = tone; };

  function blank() {
    return { key: crypto.randomUUID(), gift: crypto.randomUUID(), lines: [], method: "", split: null, edit: null, saved: {} };
  }
  function reset({ keepStatus = false } = {}) {
    row = blank();
    for (const id of ["dsName", "dsPhone", "dsNote"]) $(id).value = "";
    $("dsName").dispatchEvent(new Event("blur"));
    host.querySelectorAll(".ds-name small").forEach((n) => { n.textContent = ""; });
    $("dsGift").value = "";
    if (!keepStatus) say("");
    draw();
  }

  /* ── the row being written ── */
  const amounts = () => row.split || (row.method ? { [row.method]: totalDue(row.lines) } : {});
  const paid = () => PAY_KEYS.reduce((sum, key) => sum + num(amounts()[key]), 0);

  function addService(service, extra = {}) {
    const same = row.lines.find((l) => Number(l.serviceId) === Number(service.id) && !l.bookingId && !l.contractId && l.due == null && !extra.bookingId);
    if (same) same.qty += 1;
    else row.lines.push({ serviceId: service.id, slug: service.slug, name: service.name, price: num(service.price), qty: 1, off: 0, due: null, contractId: null, bookingId: null, ...extra });
    changed();
  }
  function changed() {
    row.split = null; // amounts typed for the old total would no longer add up
    say("");
    draw();
  }
  const packagesFor = (line) => packageOptions(cache.contracts, cache.redemptions, cache.customers, $("dsName").value, $("dsPhone").value, line.serviceId, day());

  function openBooked(group) {
    reset();
    row.booked = true;
    $("dsName").value = group[0].customer_name || "";
    $("dsPhone").value = group[0].phone || "";
    const worker = group.find((b) => b.performed_by)?.performed_by;
    if (worker) $("dsStaff").value = String(worker);
    for (const b of group) {
      const service = cache.services.find((s) => Number(s.id) === Number(b.service_id));
      if (service) addService(service, { bookingId: b.id });
    }
    $("dsForm").scrollIntoView?.({ block: "nearest" });
  }

  function openSaved(sales) {
    reset();
    const first = sales[0];
    const lines = sales.length === 1 && !first.booking_id && !num(first.gift_card) ? parseServices(first.services, cache.services) : null;
    const sum = sales.reduce((t, s) => t + PAY_KEYS.reduce((n, k) => n + num(s[k]), 0), 0);
    const open = lines && totalDue(lines) === sum;
    row.edit = { sales, open, sum, gift: sales.some((s) => num(s.gift_card) > 0) };
    row.lines = open ? lines.map((l) => ({ contractId: null, bookingId: null, ...l })) : [];
    const pay = Object.fromEntries(PAY_KEYS.map((k) => [k, sales.reduce((t, s) => t + num(s[k]), 0)]));
    const used = PAY_KEYS.filter((k) => pay[k] > 0);
    if (used.length === 1) row.method = used[0];
    else if (used.length) row.split = pay;
    $("dsName").value = first.customer_name || "";
    $("dsPhone").value = first.phone || "";
    $("dsNote").value = first.note || "";
    if (first.staff_id) $("dsStaff").value = String(first.staff_id);
    draw();
    $("dsForm").scrollIntoView?.({ block: "nearest" });
  }

  function draw() {
    const edit = row.edit, fixed = edit && !edit.open, due = fixed ? edit.sum : totalDue(row.lines);
    $("dsMode").hidden = !edit;
    $("dsMode").textContent = !edit ? "" : fixed
      ? `Засаж байна · ${money(due)} · ${edit.gift ? "ажилтан, тэмдэглэлийг" : "төлбөрийн хэлбэр, ажилтан, тэмдэглэлийг"} солино. Дүн, үйлчилгээ хэвээр үлдэнэ.`
      : "Засаж байна. Хадгалахад энэ мөр өөрчлөгдөнө, шинэ мөр нэмэгдэхгүй.";
    if (edit?.sales.length === 1) { // deleting sits behind «Засах», out of reach of a slip on the list
      const sale = edit.sales[0], pending = ctx.isPendingDelete(sale.id);
      const b = button(pending ? "Устгах хүсэлт илгээсэн" : "Энэ мөрийг устгах", "btn-sm ghost", async () => { await ctx.remove(sale); reset(); render(); });
      b.disabled = pending;
      $("dsMode").append(b);
    }
    $("dsName").readOnly = $("dsPhone").readOnly = Boolean(row.booked || fixed);
    $("dsPick").hidden = Boolean(fixed);
    drawPick();
    drawLines();
    // payment
    const host = $("dsPay");
    host.replaceChildren();
    host.hidden = (!due && !fixed) || Boolean(edit?.gift);
    for (const [key, label] of PAYS) {
      if (edit && key === "gift_card") continue; // a card's balance is corrected on the card itself
      const on = !row.split && row.method === key;
      const b = button(label, "chip-btn" + (on ? " on" : ""), () => {
        row.split = null;
        row.method = on ? "" : key;
        if (row.method === "internal_amount") row.lines.forEach((l) => { l.off = 0; if (!l.contractId) l.due = null; });
        say("");
        draw();
      });
      b.dataset.pay = key;
      b.setAttribute("aria-pressed", String(on));
      host.append(b);
    }
    if (!fixed || edit.sales.length === 1) {
      const b = button("Хувааж төлөх", "chip-btn" + (row.split ? " on" : ""), () => { row.split = row.split ? null : { ...(row.method && row.method !== "internal_amount" ? { [row.method]: due } : {}) }; draw(); });
      b.dataset.pay = "split";
      b.setAttribute("aria-pressed", String(Boolean(row.split)));
      host.append(b);
    }
    drawSplit(due);
    const gift = !edit && num(amounts().gift_card) > 0;
    $("dsGiftField").hidden = !gift;
    if (gift && !gifts) void loadGifts();
    $("dsTotal").textContent = row.lines.length || fixed ? money(due) : "";
    $("dsSave").textContent = edit ? "Засвар хадгалах" : "Хадгалах";
    $("dsSave").disabled = busy || !canWrite();
    if (!canWrite()) say("Өмнөх өдрийг зөвхөн харна. Засвар хэрэгтэй бол админд хэлнэ үү.");
    drawHint();
  }

  function drawPick() {
    const host = $("dsPick"), all = services();
    host.replaceChildren();
    for (const [slug, , label] of DEVICES) {
      const service = all.find((s) => s.slug === slug);
      if (!service) continue;
      const count = row.lines.filter((l) => l.slug === slug).reduce((n, l) => n + l.qty, 0);
      const b = button("", "ds-device" + (count ? " on" : ""), () => addService(service));
      b.dataset.slug = slug;
      b.append(el("b", label), el("small", money(service.price)));
      if (count) b.append(el("i", String(count)));
      b.setAttribute("aria-label", `${label} нэмэх${count ? ", одоо " + count : ""}`);
      host.append(b);
    }
    // hands-on services: one list per family, as they are nested in «Үйлчилгээ, үнэ»
    for (const parent of all.filter((s) => !s.parent_id && !deviceOf(s.slug))) {
      const family = [parent, ...all.filter((s) => Number(s.parent_id) === Number(parent.id))];
      const select = el("select", "", "ctl ds-family");
      select.dataset.slug = parent.slug;
      select.setAttribute("aria-label", parent.name);
      select.add(new Option("+ " + parent.name, ""));
      family.forEach((s) => select.add(new Option(`${s.name} · ${money(s.price)}`, String(s.id))));
      select.onchange = () => { const s = family.find((x) => String(x.id) === select.value); if (s) addService(s); };
      host.append(select);
    }
  }

  function drawLines() {
    const host = $("dsLines");
    host.replaceChildren();
    row.lines.forEach((line, index) => {
      const item = el("div", "", "ds-line");
      const less = button("−", "btn-sm ghost", () => { if (line.qty > 1) { line.qty -= 1; line.due = null; } else row.lines.splice(index, 1); changed(); });
      less.setAttribute("aria-label", `${line.name} хасах`);
      const name = el("span", line.name + (line.qty > 1 ? ` ×${line.qty}` : ""), "ds-line-name");
      if (line.bookingId) name.append(el("small", " · цагтай"));
      const off = el("select", "", "ctl sm");
      off.setAttribute("aria-label", `${line.name} хөнгөлөлт`);
      const offs = OFFS.includes(num(line.off)) ? OFFS : [...OFFS, num(line.off)].sort((a, b) => a - b);
      offs.forEach((p) => off.add(new Option(p ? `−${p}%` : "Бүтэн үнэ", String(p))));
      if (!line.bookingId && !row.edit) packagesFor(line).forEach(({ contract, remaining }) => {
        if (remaining >= line.qty || Number(line.contractId) === Number(contract.id)) off.add(new Option(`Багцаас · ${contract.package_label} (${remaining} үлдсэн)`, "pkg:" + contract.id));
      });
      if (line.due != null) off.add(new Option("Тохирсон дүн", "due"));
      off.value = line.contractId ? "pkg:" + line.contractId : line.due != null ? "due" : String(num(line.off));
      if (row.method === "internal_amount") off.disabled = true;
      off.onchange = () => {
        line.due = null; line.contractId = null; line.off = 0;
        if (off.value.startsWith("pkg:")) line.contractId = Number(off.value.slice(4));
        else line.off = Number(off.value);
        changed();
      };
      const amount = el("input", "", "ctl sm num");
      amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.inputMode = "numeric";
      amount.value = String(lineDue(line));
      amount.disabled = Boolean(line.contractId) || row.method === "internal_amount";
      amount.setAttribute("aria-label", `${line.name} авах дүн`);
      amount.onchange = () => {
        const value = Math.round(Number(amount.value));
        if (!(value > 0) || value > lineList(line)) { amount.value = String(lineDue(line)); say(`Дүн 1-ээс ${money(lineList(line))} хооронд байна.`, "err"); return; }
        line.off = 0;
        line.due = value === lineList(line) ? null : value;
        changed();
      };
      item.append(less, name, off, amount);
      host.append(item);
    });
  }

  function drawSplit(due) {
    const host = $("dsSplit");
    host.hidden = !row.split;
    host.replaceChildren();
    if (!row.split) return;
    const left = el("p", "", "page-sub");
    const sum = () => {
      const rest = due - paid();
      left.textContent = rest ? (rest > 0 ? `Үлдсэн ${money(rest)}` : `${money(-rest)} илүү байна`) : "Дүн таарлаа ✓";
    };
    for (const [key, label] of PAYS) {
      if (key === "internal_amount" || (row.edit && key === "gift_card")) continue;
      const field = el("label", label), input = el("input", "", "ctl sm");
      input.type = "number"; input.min = "0"; input.step = "1"; input.inputMode = "numeric"; input.dataset.split = key;
      input.value = row.split[key] ? String(row.split[key]) : "";
      // Tapping an empty bank offers what is still missing, so the second part needs no arithmetic.
      input.onfocus = () => { const rest = due - paid(); if (!input.value && rest > 0 && paid() > 0) { input.value = String(rest); row.split[key] = rest; sum(); input.select(); } };
      input.oninput = () => { row.split[key] = Math.max(0, Math.round(Number(input.value) || 0)); sum(); if (key === "gift_card") { $("dsGiftField").hidden = !row.split.gift_card; if (row.split.gift_card && !gifts) void loadGifts(); } };
      field.append(input);
      host.append(field);
    }
    host.append(left);
    sum();
  }

  async function loadGifts() {
    gifts = [];
    const [cards, uses] = await Promise.all([
      ctx.db().from("gift_cards").select("id,code,recipient_name,recipient_phone,amount").is("archived_at", null),
      ctx.fetchAll(() => ctx.db().from("gift_card_uses").select("card_id,amount").order("id")),
    ]);
    if (cards.error || uses.error) { gifts = null; say("Gift card-ын жагсаалт уншигдсангүй. Дахин сонгоно уу.", "err"); return; }
    gifts = (cards.data || []).map((c) => ({ ...c, balance: num(c.amount) - (uses.data || []).filter((u) => Number(u.card_id) === Number(c.id)).reduce((n, u) => n + num(u.amount), 0) })).filter((c) => c.balance > 0);
    const select = $("dsGift"), key = nameKey($("dsName").value);
    gifts.sort((a, b) => Number(nameKey(b.recipient_name) === key) - Number(nameKey(a.recipient_name) === key) || String(a.recipient_name).localeCompare(String(b.recipient_name)));
    select.replaceChildren(new Option("Сонгох", ""), ...gifts.map((c) => new Option(`${c.recipient_name} · ${c.code} · ${money(c.balance)}`, String(c.id))), new Option("Бүртгэлгүй карт", "none"));
    if (gifts.length && key && nameKey(gifts[0].recipient_name) === key) select.value = String(gifts[0].id);
  }

  /* ── people who booked for this day and are not written down yet ── */
  function bookedGroups() {
    return bookingGroups(cache.bookings.filter((b) => b.booked_date === day() && b.status !== "cancelled" && !b.team_id && !ctx.hasClaim(b.id)))
      .flatMap((group) => {
        const open = group.filter((b) => b.booking_kind !== "package" && b.payment_status !== "paid");
        const pack = group.filter((b) => b.booking_kind === "package" && b.status !== "done");
        return [...(open.length ? [{ group: open, pack: false }] : []), ...(pack.length ? [{ group: pack, pack: true }] : [])];
      })
      .sort((a, b) => String(a.group[0].starts_at).localeCompare(String(b.group[0].starts_at)));
  }
  function drawBooked() {
    const host = $("dsBooked"), rows = bookedGroups();
    host.replaceChildren();
    host.hidden = !rows.length;
    if (!rows.length) return;
    host.append(el("span", "Цаг авсан:"));
    for (const { group, pack } of rows) {
      const b = button(`${group[0].booked_time || ""} ${group[0].customer_name || "Нэргүй"}${pack ? " · багц" : ""}`, "chip-btn", () => (pack ? ctx.openPackageBooking(group[0]) : openBooked(group)));
      b.dataset.booked = String(group[0].id);
      host.append(b);
    }
  }
  // Typing a name that has an appointment today would otherwise record the visit twice.
  function drawHint() {
    const hint = $("dsHint"), key = nameKey($("dsName").value);
    hint.replaceChildren();
    const match = !row.booked && !row.edit && key.length > 1 ? bookedGroups().find((g) => nameKey(g.group[0].customer_name) === key) : null;
    hint.hidden = !match;
    if (!match) return;
    hint.append(el("span", `${match.group[0].customer_name} ${match.group[0].booked_time || ""} цагт захиалгатай.`), button("Захиалгаар нь бүртгэх", "btn-sm ghost", () => (match.pack ? ctx.openPackageBooking(match.group[0]) : openBooked(match.group))));
  }

  /* ── saving ── */
  const fail = (text, id) => { say(text, "err"); if (id) $(id).focus(); return false; };
  function check() {
    const due = row.edit && !row.edit.open ? row.edit.sum : totalDue(row.lines);
    if (!$("dsName").value.trim()) return fail("Нэрээ бичнэ үү.", "dsName");
    if (!row.lines.length && !(row.edit && !row.edit.open)) return fail("Үйлчилгээгээ сонгоно уу.");
    if (!$("dsStaff").value) return fail("Үйлчилсэн ажилтнаа сонгоно уу.", "dsStaff");
    if (row.edit?.gift) return true;
    if (due && !paid()) return fail("Төлбөрөө сонгоно уу.");
    if (due && paid() !== due) return fail(`Төлбөр ${money(Math.abs(due - paid()))} ${paid() < due ? "дутуу" : "илүү"} байна.`);
    if (!row.edit && num(amounts().gift_card)) {
      if (!$("dsGift").value) return fail("Аль gift card болохыг сонгоно уу.", "dsGift");
      const card = gifts?.find((c) => String(c.id) === $("dsGift").value);
      if (card && num(amounts().gift_card) > card.balance) return fail(`Энэ картад ${money(card.balance)} үлдсэн. «Хувааж төлөх»-өөр зөрүүг нь авна уу.`);
    }
    return true;
  }
  const missingFunction = (error) => error?.code === "PGRST202" || /could not find the function/i.test(error?.message || "");

  async function saveBooked(lines, pay, staff, note) {
    const p_lines = lines.map((l) => ({ booking_id: l.bookingId, ...(l.due != null ? { due: l.due } : { off: num(l.off) }) }));
    const p_sale = { ...pay, staff_id: staff.id, customer_name: $("dsName").value.trim(), note };
    const result = await ctx.db().rpc("pay_visit", { p_lines, p_sale });
    if (!result.error) {
      if (result.data.already_paid) say("Энэ захиалга өмнө нь төлөгдсөн байна.", "err");
      return result.data;
    }
    if (!missingFunction(result.error)) throw result.error;
    // Until the database update is installed a booked visit can only be taken at full price.
    if (lines.some((l) => num(l.off) || l.due != null)) throw new Error("Цагтай хүний хөнгөлөлтийг хадгалах шинэчлэл өгөгдлийн санд ороогүй байна. Админд хэлнэ үү.");
    const old = await ctx.db().rpc("pay_bookings", { p_booking_ids: lines.map((l) => l.bookingId), p_sale });
    if (old.error) throw old.error;
    return old.data;
  }
  async function insertOnce(table, rows) {
    let result = await ctx.db().from(table).insert(rows).select();
    // An older database without the list-price column still takes the row; the discount stays readable in `services`.
    if (result.error?.code === "PGRST204" && /quoted_price/.test(result.error.message)) {
      result = await ctx.db().from(table).insert(rows.map(({ quoted_price, ...row }) => row)).select();
    }
    if (!result.error) return result.data || [];
    if (result.error.code !== "23505") throw result.error;
    const again = await ctx.db().from(table).select("*").in("source_key", rows.map((r) => r.source_key));
    if (again.error) throw again.error;
    return again.data || [];
  }

  async function save() {
    if (busy || !canWrite() || !check()) return;
    busy = true; $("dsSave").disabled = true; say("Хадгалж байна…");
    const staff = staffList().find((s) => String(s.id) === $("dsStaff").value), note = $("dsNote").value.trim() || null;
    const name = $("dsName").value.trim().replace(/\s+/g, " "), phone = $("dsPhone").value.trim() || null, pay = amounts();
    try {
      if (row.edit) await saveEdit({ staff, note, name, phone, pay });
      else {
        const booked = row.lines.filter((l) => l.bookingId), pack = row.lines.filter((l) => l.contractId), walk = row.lines.filter((l) => !l.bookingId && !l.contractId);
        const [bookedPay, walkPay] = splitPay(pay, totalDue(booked));
        if (pack.length && !row.saved.pack) {
          const rows = await insertOnce("package_redemptions", pack.map((l, i) => ({ contract_id: l.contractId, used_on: day(), units: l.qty, service_id: l.serviceId, service_label: l.name, staff_id: staff.id, notes: note, source_key: `day:${row.key}:${i}` })));
          row.saved.pack = true;
          ctx.onPackage(rows);
        }
        if (booked.length && !row.saved.booked) { ctx.onPaid(await saveBooked(booked, bookedPay, staff, note)); row.saved.booked = true; }
        if (walk.length && !row.saved.walk) {
          const rows = await insertOnce("sales", [{ ...saleColumns(walk, walkPay, staff), sale_date: day(), customer_name: name, phone, note, source: "manual", source_key: "day:" + row.key }]);
          row.saved.walk = true;
          ctx.onPaid({ sales: rows });
        }
        const card = gifts?.find((c) => String(c.id) === $("dsGift").value);
        if (num(pay.gift_card) && card) {
          const used = await ctx.db().rpc("use_gift_card", { p: { request_id: row.gift, staff_id: staff.id, card_id: card.id, amount: num(pay.gift_card), used_on: day(), service: servicesText(row.lines), note: `Өдрийн бүртгэл · ${name}` } });
          if (used.error) throw new Error("Төлбөр бүртгэгдсэн, картаас хасагдсангүй: " + used.error.message);
          ctx.onGift();
        }
        gifts = null;
      }
      const warned = $("dsStatus").dataset.tone === "err";
      busy = false;
      reset({ keepStatus: true });
      if (!warned) say(`${name} хадгалагдлаа.`, "ok");
      render();
      $("dsName").focus();
    } catch (error) {
      busy = false;
      const part = Object.keys(row.saved).length ? " Нэг хэсэг нь хадгалагдсан. Дахин «Хадгалах» дарахад үлдсэн нь л нэмэгдэнэ." : "";
      draw();
      say((error?.message || "Хадгалж чадсангүй.") + part, "err");
    }
  }

  async function saveEdit({ staff, note, name, phone, pay }) {
    const { sales, open, gift } = row.edit, out = [];
    for (const sale of sales) {
      let patch = { staff_id: staff.id, therapist: staff.name, note };
      if (open) patch = { ...saleColumns(row.lines, pay, staff), customer_name: name, phone, note };
      else if (!gift) {
        const sum = PAY_KEYS.reduce((n, k) => n + num(sale[k]), 0);
        for (const key of PAY_KEYS) patch[key] = sales.length === 1 ? num(pay[key]) : row.method ? (key === row.method ? sum : 0) : num(sale[key]);
        patch.is_internal = patch.internal_amount > 0;
      }
      const { data, error } = await ctx.db().from("sales").update(patch).eq("id", sale.id).select().maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Энэ мөрийг зөвхөн админ засна.");
      out.push(data);
    }
    ctx.onPaid({ sales: out });
  }

  /* ── the day, as the Sheet shows it ── */
  const daySales = () => cache.sales.filter((s) => s.sale_date === day() && !s.archived_at && ctx.reportable(s));
  const dayUses = () => cache.redemptions.filter((r) => r.used_on === day());
  function visits() {
    const rows = new Map();
    for (const s of [...daySales()].sort((a, b) => Number(a.id) - Number(b.id))) {
      const key = s.booking_id ? `b:${nameKey(s.customer_name)}|${s.phone || ""}` : "s:" + s.id; // a booked visit is stored per device; show it as one person
      if (!rows.has(key)) rows.set(key, { sales: [], uses: [] });
      rows.get(key).sales.push(s);
    }
    for (const u of dayUses()) {
      const key = `p:${u.contract_id}:${u.staff_id}`;
      if (!rows.has(key)) rows.set(key, { sales: [], uses: [] });
      rows.get(key).uses.push(u);
    }
    return [...rows.values()];
  }
  function drawList() {
    const body = $("dsBody"), all = cache.services, list = visits(), t = dayTotals(daySales(), dayUses(), all);
    // The three everyday banks always have a column; the rest appear on the days they are used.
    const pays = PAYS.filter(([key], i) => i < 3 || t.pays[key]);
    const head = el("tr");
    ["№", "Нэр", ...DEVICES.map((d) => d[3]), "Бариа, хөнгөлөлт", "Ажилтан", ...pays.map((p) => p[1]), "Тэмдэглэл", ""].forEach((h) => head.append(el("th", h)));
    $("dsHead").replaceChildren(head);
    body.replaceChildren();
    list.forEach((v, i) => {
      const own = dayTotals(v.sales, v.uses, all), first = v.sales[0], contract = v.uses.length ? cache.contracts.find((c) => Number(c.id) === Number(v.uses[0].contract_id)) : null;
      const tr = el("tr", "", v.uses.length ? "ds-pack" : own.pays.internal_amount ? "ds-internal" : own.pays.barter ? "ds-barter" : own.pays.invoice ? "ds-invoice" : "");
      tr.append(el("td", String(i + 1)), el("td", first ? first.customer_name || "Нэргүй" : contract?.customer_label || "—", "t-strong"));
      for (const [slug] of DEVICES) tr.append(el("td", own.devices[slug] ? String(own.devices[slug]) : "", "ds-n"));
      const other = v.uses.length
        ? v.uses.filter((u) => !deviceOf(all.find((s) => Number(s.id) === Number(u.service_id))?.slug)).map((u) => u.service_label)
        : v.sales.flatMap((s) => String(s.services || "").split(";")).map((p) => p.trim()).filter((p) => p && (!all.some((s) => deviceOf(s.slug) && p.startsWith(s.name)) || /[−=]/.test(p)));
      tr.append(el("td", other.join("; "), "ds-other"));
      const worker = first ? first.therapist : cache.staff.find((s) => Number(s.id) === Number(v.uses[0].staff_id))?.name;
      tr.append(el("td", worker || ""));
      for (const [key] of pays) tr.append(el("td", own.pays[key] ? own.pays[key].toLocaleString("en-US") : "", "ds-m"));
      tr.append(el("td", v.uses.length ? `Багц · ${contract?.package_label || ""}` : first.note || "", "ds-other"));
      const act = el("td", "", "ds-act");
      if (v.sales.length && canWrite() && !v.sales.some((s) => s.package_contract_id)) {
        act.append(button("Засах", "btn-sm ghost", () => openSaved(v.sales)));
      }
      tr.append(act);
      body.append(tr);
    });
    if (!list.length) { const tr = el("tr"), td = el("td", "Өнөөдрийн бүртгэл хоосон байна. Дээр нэрийг нь бичээд эхэлнэ үү."); td.colSpan = 6 + DEVICES.length + pays.length; tr.append(td); body.append(tr); }
    const foot = el("tr");
    foot.append(el("td"), el("td", `Нийт ${list.length}`));
    for (const [slug] of DEVICES) foot.append(el("td", String(t.devices[slug] || ""), "ds-n"));
    foot.append(el("td"), el("td"));
    for (const [key] of pays) foot.append(el("td", t.pays[key] ? t.pays[key].toLocaleString("en-US") : "", "ds-m"));
    const net = el("td", `Орсон мөнгө ${money(t.received)}`, "ds-net"); net.colSpan = 2;
    foot.append(net);
    $("dsFoot").replaceChildren(foot);
    $("dsPeople").textContent = t.people.length ? "Бариа, гоо сайхны дүн: " + t.people.map(([who, sum]) => `${who} ${money(sum)}`).join(" · ") : "";
  }

  // Another desk may have written rows since the page was opened.
  async function refresh() {
    if (!ctx.db() || !host.classList.contains("on") || busy) return;
    const wanted = day();
    const result = await ctx.fetchAll(() => ctx.db().from("sales").select("*").eq("sale_date", wanted).is("archived_at", null).order("id"));
    if (result.error || wanted !== day()) return;
    cache.sales = [...(result.data || []).reverse(), ...cache.sales.filter((s) => s.sale_date !== wanted)];
    drawList();
  }

  function drawStaff() {
    const select = $("dsStaff"), before = select.value, self = ctx.employee();
    select.replaceChildren(new Option("Сонгох", ""), ...staffList().map((s) => new Option(s.name, String(s.id))));
    select.value = staffList().some((s) => String(s.id) === before) ? before : self ? String(self.id) : "";
  }
  function render() {
    const today = ctx.today(), date = $("dsDate");
    // Left open overnight, the screen moves on with the calendar instead of writing to yesterday.
    if (!date.value || (loadedDay && loadedDay !== today && date.value === loadedDay)) date.value = today;
    loadedDay = today;
    date.max = ctx.isAdmin() ? "" : today;
    date.min = ctx.isAdmin() ? "" : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    drawStaff();
    drawBooked();
    draw();
    drawList();
  }

  customerPicker($("dsName"), () => ctx.customers(), (c) => { if (c) $("dsPhone").value = c.phone || ""; if (row) draw(); });
  $("dsName").placeholder = "Нэр бичих";
  // With nothing typed yet the whole customer list would cover the device buttons.
  const hideWhenEmpty = () => { if (!$("dsName").value.trim()) host.querySelector(".ds-name .customer-suggestions").hidden = true; };
  $("dsName").addEventListener("focus", hideWhenEmpty);
  $("dsName").addEventListener("input", () => { hideWhenEmpty(); drawLines(); drawHint(); });
  $("dsPhone").oninput = () => drawLines();
  $("dsDate").onchange = () => { reset(); render(); void refresh(); };
  $("dsClear").onclick = () => { reset(); $("dsName").focus(); };
  $("dsForm").onsubmit = (event) => { event.preventDefault(); void save(); };
  $("dsName").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); host.querySelector(".ds-name .customer-suggestions").hidden = true; $("dsPick").querySelector("button")?.focus(); } });
  window.addEventListener("focus", () => void refresh());
  row = blank();
  return { render, refresh };
}
