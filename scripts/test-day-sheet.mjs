// «Өдрийн бүртгэл» on a fake database with invented people. Needs jsdom:
//   CRYO_JSDOM_MODULE=/path/to/node_modules/jsdom/lib/api.js node scripts/test-day-sheet.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const spec = process.env.CRYO_JSDOM_MODULE;
const { JSDOM } = await import(spec ? pathToFileURL(spec).href : "jsdom");
const dom = new JSDOM('<section id="p" class="view on"></section>', { url: "https://test.local/" });
for (const k of ["window", "document", "Event", "Option", "KeyboardEvent", "MouseEvent", "HTMLElement"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];
const { mountDaySheet, lineDue, servicesText, parseServices, splitPay, saleColumns, dayTotals } = await import("../day-sheet.js");

const TODAY = "2027-01-04";
const services = [
  { id: 1, slug: "cryocabin", name: "Cryo Cabin", price: 100000, active: true },
  { id: 2, slug: "oxypro", name: "OxyPro", price: 80000, active: true },
  { id: 3, slug: "ledpro", name: "LedPro", price: 60000, active: true },
  { id: 8, slug: "massage", name: "Бариа", price: 150000, active: true },
  { id: 9, slug: "back", name: "Нурууны бариа", price: 120000, active: true, parent_id: 8 },
];
// arithmetic
const L = (id, x = {}) => { const s = services.find((s) => s.id === id); return { serviceId: id, slug: s.slug, name: s.name, price: s.price, qty: 1, off: 0, due: null, ...x }; };
assert.equal(lineDue(L(2, { off: 50, qty: 2 })), 80000);
assert.equal(lineDue(L(2, { due: 79000 })), 79000);
assert.equal(lineDue(L(2, { contractId: 4 })), 0);
const mixed = [L(1), L(2, { off: 50 }), L(9, { due: 90000, qty: 2 })];
assert.equal(servicesText(mixed), "Cryo Cabin ×1; OxyPro ×1 −50%; Нурууны бариа ×2 =90000₮");
assert.deepEqual(parseServices(servicesText(mixed), services).map((l) => [l.serviceId, l.qty, l.off, l.due]), [[1, 1, 0, null], [2, 1, 50, null], [9, 2, 0, 90000]]);
assert.equal(parseServices("чөлөөт бичвэр", services), null);
assert.deepEqual(splitPay({ golomt: 70, khan: 50 }, 100)[0].khan, 30);
assert.deepEqual(splitPay({ golomt: 70, khan: 50 }, 100)[1].khan, 20);
const cols = saleColumns(mixed, { khan: 230000 }, { id: 5, name: "Тест Ажилтан" });
assert.deepEqual([cols.cryo_cabin, cols.oxy_pro, cols.therapist_amount, cols.quoted_price, cols.khan], [1, 1, 90000, 420000, 230000]);

// screen
const calls = [], tables = { gift_cards: [{ id: 1, code: "T-1", recipient_name: "Тест Дөрөв", amount: 50000 }], gift_card_uses: [] };
let failNext = null, rpcMissing = false, nextId = 100;
const query = (table) => {
  const q = { op: "select" };
  const run = () => {
    if (q.op !== "select") calls.push({ table, op: q.op, rows: q.rows, id: q.id });
    if (failNext && q.op !== "select") { const error = failNext; failNext = null; return { data: null, error }; }
    if (q.op === "insert") return { data: q.rows.map((r) => ({ id: nextId++, ...r })), error: null };
    if (q.op === "update") { const row = { ...cache.sales.find((s) => s.id === q.id), ...q.rows }; return { data: row, error: null }; }
    return { data: (q.keys ? [{ id: 777, sale_date: TODAY, source_key: q.keys[0], customer_name: "Давхар", khan: 1 }] : tables[table] || cache[table] || []), error: null };
  };
  const api = { select: () => api, is: () => api, order: () => api, eq: (k, v) => { if (k === "id") q.id = v; return api; }, in: (_k, v) => { q.keys = v; return api; },
    insert: (rows) => { q.op = "insert"; q.rows = rows; return api; }, update: (rows) => { q.op = "update"; q.rows = rows; return api; },
    maybeSingle: async () => run(), then: (ok, no) => Promise.resolve().then(run).then(ok, no) };
  return api;
};
const db = { from: query, rpc: async (name, args) => {
  calls.push({ rpc: name, args });
  if (name === "pay_visit" && rpcMissing) return { error: { code: "PGRST202", message: "Could not find the function" } };
  if (name === "pay_visit" || name === "pay_bookings") return { data: { bookings: [], sales: [{ id: nextId++, booking_id: 50, sale_date: TODAY, customer_name: "Тест Хоёр", services: "OxyPro", khan: 40000 }] } };
  return { data: {} };
} };
const cache = { services, staff: [{ id: 5, name: "Тест Ажилтан", active: true }, { id: 6, name: "Тест Бариач", active: true }], sales: [], redemptions: [], contracts: [], customers: [], bookings: [
  { id: 50, customer_name: "Тест Хоёр", phone: "00000002", service_id: 2, booked_date: TODAY, booked_time: "11:00", starts_at: TODAY + "T03:00:00Z", status: "confirmed", payment_status: "unpaid", booking_kind: "standard" } ] };
let admin = false, pdate = TODAY;
const sheet = mountDaySheet(document.getElementById("p"), { cache, db: () => db, fetchAll: async (b) => b(), today: () => pdate, isAdmin: () => admin, employee: () => null, customers: () => [], reportable: () => true, hasClaim: () => false, openPackageBooking() {}, isPendingDelete: () => false, remove: async () => {}, onGift() {},
  onPaid: (d) => { for (const s of d.sales) cache.sales = [s, ...cache.sales.filter((x) => x.id !== s.id)]; },
  onPackage: (rows) => cache.redemptions.push(...rows) });
sheet.render();
const $ = (q) => document.querySelector(q);
const wait = () => new Promise((r) => setTimeout(r, 5));
const save = async () => { $("#dsForm").dispatchEvent(new Event("submit", { cancelable: true })); await wait(); };
const name = (v) => { $("#dsName").value = v; $("#dsName").dispatchEvent(new Event("input")); };
const tap = (slug) => $(`.ds-device[data-slug="${slug}"]`).click();
const pay = (key) => $(`#dsPay [data-pay="${key}"]`).click();
const off = (i, v) => { const s = document.querySelectorAll(".ds-line select")[i]; s.value = v; s.dispatchEvent(new Event("change")); };

// 1. walk-in, two devices, one at 50%, no phone, one bank
name("Тест Нэг"); tap("cryocabin"); tap("oxypro"); off(1, "50");
await save(); assert.match($("#dsStatus").textContent, /ажилтнаа сонго/); assert.equal(calls.length, 0);
$("#dsStaff").value = "5"; await save(); assert.match($("#dsStatus").textContent, /Төлбөрөө сонго/);
pay("golomt"); assert.match($("#dsTotal").textContent, /140,000/);
await save();
let w = calls.pop(); assert.equal(w.table, "sales"); assert.equal(w.rows[0].golomt, 140000); assert.equal(w.rows[0].phone, null); assert.match(w.rows[0].source_key, /^day:/);
assert.match($("#dsStatus").textContent, /Тест Нэг хадгалагдлаа/); assert.equal($("#dsName").value, ""); assert.equal($("#dsStaff").value, "5", "therapist stays picked");
assert.match($("#dsFoot").textContent, /140,000/);

// 2. lost answer, pressed again: the same key, no second row in the list
name("Тест Гурав"); tap("ledpro"); pay("cash"); failNext = { message: "network" }; await save();
const firstKey = calls.pop().rows[0].source_key; assert.match($("#dsStatus").textContent, /network/); assert.equal($("#dsName").value, "Тест Гурав", "nothing typed is lost");
failNext = { code: "23505", message: "duplicate" }; await save(); assert.equal(calls.pop().rows[0].source_key, firstKey);

// 2b. a database without the list-price column still takes the row
name("Тест Зургаа"); tap("ledpro"); pay("cash"); failNext = { code: "PGRST204", message: "Could not find the 'quoted_price' column" }; await save();
assert.match($("#dsStatus").textContent, /хадгалагдлаа/); assert.equal("quoted_price" in calls.pop().rows[0], false); calls.length = 0;

// 3. typing a booked person's name offers the booking; a booked line plus a walk-in line, split payment
name("Тест Хоёр"); assert.equal($("#dsHint").hidden, false); $("#dsHint button").click(); assert.equal(document.querySelectorAll(".ds-line").length, 1);
off(0, "50"); tap("ledpro"); pay("split");
const part = (k, v) => { const i = $(`[data-split="${k}"]`); i.value = v; i.dispatchEvent(new Event("input")); };
part("khan", "90000"); await save(); assert.match($("#dsStatus").textContent, /10,000 дутуу/);
part("cash", "10000"); await save();
const [visit, walk] = calls.splice(0); assert.equal(visit.rpc, "pay_visit"); assert.deepEqual(visit.args.p_lines, [{ booking_id: 50, off: 50 }]); assert.equal(visit.args.p_sale.khan, 40000); assert.equal(walk.rows[0].khan, 50000); assert.equal(walk.rows[0].cash, 10000);

// 4. database update not installed: full price still works, a discount is refused in plain words
rpcMissing = true; cache.bookings[0].payment_status = "unpaid"; sheet.render();
$(".ds-booked button").click(); pay("khan"); await save(); assert.deepEqual(calls.splice(0).map((c) => c.rpc), ["pay_visit", "pay_bookings"]);
$(".ds-booked button").click(); off(0, "30"); pay("khan"); await save(); assert.match($("#dsStatus").textContent, /Админд хэлнэ/); calls.splice(0); rpcMissing = false; $("#dsClear").click();

// 5. package line: no payment asked, units counted
cache.contracts = [{ id: 30, customer_label: "Тест Тав", package_label: "Тест багц", status: "active", total_units: 5, service_units: [{ service_id: 1, units: 5 }] }];
name("Тест Тав"); tap("cryocabin");
const packs = [...document.querySelectorAll(".ds-line option")].filter((o) => o.value.startsWith("pkg:"));
assert.equal(packs.length, 1); off(0, packs[0].value); assert.equal($("#dsPay").hidden, true); await save(); const c = calls.pop(); assert.equal(c.table, "package_redemptions"); assert.equal(c.rows[0].units, 1); assert.match($("#dsBody").textContent, /Тест багц/);
$("#dsClear").click();

// 6. edit in place keeps the row; yesterday is read-only for staff, writable for admin
const before = cache.sales.length; [...document.querySelectorAll(".ds-act button")].find((b) => b.textContent === "Засах").click();
pay("khan"); await save(); const u = calls.pop(); assert.equal(u.op, "update"); assert.equal(u.rows.khan, 140000); assert.equal(u.rows.golomt, 0); assert.equal(cache.sales.length, before);
$("#dsDate").value = "2027-01-03"; $("#dsDate").dispatchEvent(new Event("change")); assert.equal($("#dsSave").disabled, true);
admin = true; sheet.render(); assert.equal($("#dsSave").disabled, false); admin = false;
// 7. left open overnight, it moves to the new day
$("#dsDate").value = TODAY; sheet.render(); pdate = "2027-01-05"; sheet.render(); assert.equal($("#dsDate").value, "2027-01-05");
assert.equal(dayTotals([{ khan: 5, refund: 2 }], [], services).received, 3);
console.log("PASS day sheet: walk-in, discount, split, booking, package, retry, edit, day change");
