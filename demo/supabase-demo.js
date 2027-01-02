/* A stand-in for supabase-js that lives in the page's memory: invented people,
   no network, gone on reload. Built only into preview deployments (see
   scripts/build-demo.mjs), so staff can practise without touching real records. */
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" }).format(new Date());
const at = (time) => new Date(`${TODAY}T${time}:00+08:00`).toISOString();
const service = (id, slug, name, price, parent_id = null) => ({ id, slug, name, price, parent_id, active: true, archived_at: null, category: "recovery", duration_min: 30, sort: id, description: "" });
const staff = ["Ажилтан А", "Ажилтан Б", "Ажилтан В"].map((name, i) => ({ id: i + 1, name, active: true, sort: i, role: "therapist", position: "Бариач", user_id: i ? null : "demo" }));
const booking = (id, customer_name, phone, service_id, time, extra = {}) => ({ id, ref: "DEMO-" + id, customer_name, phone, service_id, service: tables.services.find((s) => s.id === service_id).name, booked_date: TODAY, booked_time: time, starts_at: at(time), ends_at: at(time), status: "confirmed", payment_status: "pending", booking_kind: "standard", amount: 0, deposit: 0, created_at: at("08:00"), ...extra });
const sale = (id, customer_name, services, extra) => ({ id, sale_date: TODAY, customer_name, services, source: "manual", cash: 0, khan: 0, golomt: 0, invoice: 0, barter: 0, gift_card: 0, internal_amount: 0, refund: 0, therapist_amount: 0, archived_at: null, is_internal: false, created_at: at("09:00"), ...extra });

const tables = {
  profiles: [{ id: "demo", email: "demo@example.test", role: "staff", full_name: "Туршилт" }],
  services: [service(1, "cryocabin", "Cryo Cabin", 100000), service(2, "oxypro", "OxyPro", 80000), service(3, "ledpro", "LedPro", 60000), service(4, "xcryo", "X Cryo", 50000), service(5, "zerobody", "Zerobody", 90000), service(6, "normatec", "Normatec", 50000), service(7, "oxygen", "Oxygen", 30000),
    service(8, "massage", "Бариа засал", 150000), service(9, "back-massage", "Нурууны бариа", 120000, 8), service(10, "facial", "Гоо сайхан", 140000)],
  staff,
  customers: [{ id: 1, full_name: "Номин", phone: "99000001" }, { id: 2, full_name: "Тэмүүлэн", phone: "99000002" }, { id: 3, full_name: "Сараа", phone: "99000003" }, { id: 4, full_name: "Анужин", phone: "99000004" }],
  packages: [],
  customer_package_contracts: [{ id: 1, customer_id: 3, customer_label: "Сараа", package_label: "Cryo 10 удаа", total_units: 10, purchased_on: "2026-12-01", expires_on: null, status: "active", service_units: [{ service_id: 1, units: 10 }], archived_at: null }],
  package_redemptions: [3, 2, 1].map((i) => ({ id: i, contract_id: 1, used_on: "2026-12-1" + i, units: 1, service_id: 1, service_label: "Cryo Cabin", staff_id: 1, notes: null })),
  gift_cards: [{ id: 1, code: "DEMO-7", recipient_name: "Анужин", recipient_phone: "99000004", amount: 200000, archived_at: null }],
  gift_card_uses: [],
};
tables.bookings = [booking(1, "Номин", "99000001", 1, "11:00"), booking(2, "Номин", "99000001", 2, "11:30"), booking(3, "Тэмүүлэн", "99000002", 8, "14:00")];
tables.sales = [
  sale(1, "Хулан", "Cryo Cabin ×1; OxyPro ×1 −50%", { cryo_cabin: 1, oxy_pro: 1, golomt: 140000, staff_id: 1, therapist: "Ажилтан А", quoted_price: 180000 }),
  sale(2, "Бадрах", "Нурууны бариа ×1", { khan: 120000, staff_id: 2, therapist: "Ажилтан Б", therapist_amount: 120000, quoted_price: 120000 }),
  sale(3, "Уянга", "LedPro ×1", { led_pro: 1, barter: 60000, staff_id: 1, therapist: "Ажилтан А", quoted_price: 60000, note: "Контент хийнэ" }),
];
let nextId = 1000;
const fail = (message, code = "P0001") => ({ data: null, error: { message, code } });

class Query {
  constructor(table) { this.rows = tables[table] ||= []; this.op = "select"; this.filters = []; this.sorts = []; }
  select() { return this; }
  insert(rows) { this.op = "insert"; this.input = [rows].flat(); return this; }
  upsert(rows) { return this.insert(rows); }
  update(patch) { this.op = "update"; this.input = patch; return this; }
  delete() { this.op = "delete"; return this; }
  eq(k, v) { this.filters.push((r) => String(r[k]) === String(v)); return this; }
  neq(k, v) { this.filters.push((r) => String(r[k]) !== String(v)); return this; }
  is(k, v) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  in(k, v) { this.filters.push((r) => v.map(String).includes(String(r[k]))); return this; }
  gte(k, v) { this.filters.push((r) => r[k] >= v); return this; }
  lte(k, v) { this.filters.push((r) => r[k] <= v); return this; }
  gt(k, v) { this.filters.push((r) => r[k] > v); return this; }
  lt(k, v) { this.filters.push((r) => r[k] < v); return this; }
  not() { return this; } or() { return this; } ilike() { return this; } like() { return this; }
  order(k, { ascending = true } = {}) { this.sorts.push([k, ascending]); return this; }
  range(from, to) { this.slice = [from, to + 1]; return this; }
  limit(n) { this.slice = [0, n]; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  run() {
    if (this.op === "insert") {
      if (this.input.some((r) => r.source_key && this.rows.some((x) => x.source_key === r.source_key))) return fail("duplicate key", "23505");
      const made = this.input.map((r) => ({ id: nextId++, created_at: new Date().toISOString(), archived_at: null, ...r }));
      this.rows.push(...made);
      return { data: this.one ? made[0] : made, error: null };
    }
    let found = this.rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "update") found.forEach((r) => Object.assign(r, this.input));
    if (this.op === "delete") found.forEach((r) => this.rows.splice(this.rows.indexOf(r), 1));
    for (const [k, up] of [...this.sorts].reverse()) found = [...found].sort((a, b) => (a[k] === b[k] ? 0 : (a[k] > b[k]) === up ? 1 : -1));
    if (this.slice) found = found.slice(...this.slice);
    found = found.map((r) => ({ ...r }));
    return { data: this.one ? found[0] || null : found, error: null };
  }
  then(ok, no) { return Promise.resolve().then(() => this.run()).then(ok, no); }
}

const CHANNELS = ["golomt", "khan", "cash", "invoice", "barter", "gift_card", "internal_amount"];
const listPrice = (b) => tables.services.find((s) => s.id === Number(b.service_id)).price;
function payVisit(lines, p, { discounts }) {
  const rows = lines.map((l) => ({ l, b: tables.bookings.find((b) => b.id === Number(l.booking_id)) }));
  const due = ({ l, b }) => (l.due != null ? l.due : Math.round((listPrice(b) * (100 - (l.off || 0))) / 100));
  const total = rows.reduce((t, r) => t + due(r), 0), given = CHANNELS.reduce((t, k) => t + Number(p[k] || 0), 0);
  if (given !== total) return fail(`Нийт төлбөр ${total}₮ байх ёстой`);
  const left = Object.fromEntries(CHANNELS.map((k) => [k, Number(p[k] || 0)])), sales = [];
  for (const row of rows) {
    const { l, b } = row, worker = tables.staff.find((s) => s.id === Number(p.staff_id)), device = b.service_id <= 7;
    let need = due(row);
    const part = Object.fromEntries(CHANNELS.map((k) => { const take = Math.min(need, left[k]); need -= take; left[k] -= take; return [k, take]; }));
    const column = [, "cryo_cabin", "oxy_pro", "led_pro", "x_cryo", "zerobody", "normatec", "oxygen"][b.service_id];
    const made = sale(nextId++, b.customer_name, b.service + (l.due != null ? ` =${l.due}₮` : l.off ? ` −${l.off}%` : ""), { ...part, ...(column ? { [column]: 1 } : {}), booking_id: b.id, phone: b.phone, source: "booking", staff_id: worker?.id, therapist: worker?.name, therapist_amount: discounts && !device ? due(row) : 0, quoted_price: listPrice(b), note: p.note || null });
    tables.sales.push(made); sales.push({ ...made });
    Object.assign(b, { payment_status: "paid", ...(discounts ? { status: "done", performed_by: worker?.id } : {}) });
  }
  return { data: { sales, bookings: rows.map((r) => ({ ...r.b })), already_paid: false }, error: null };
}
const rpcs = {
  pay_visit: ({ p_lines, p_sale }) => payVisit(p_lines, p_sale, { discounts: true }),
  pay_bookings: ({ p_booking_ids, p_sale }) => payVisit(p_booking_ids.map((booking_id) => ({ booking_id })), p_sale, { discounts: false }),
  use_gift_card: ({ p }) => { tables.gift_card_uses.push({ id: nextId++, ...p }); return { data: {}, error: null }; },
};
const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => channel };
const session = { user: { id: "demo", email: "demo@example.test", user_metadata: {} }, access_token: "demo" };
const client = {
  from: (table) => new Query(table),
  rpc: async (name, args) => (rpcs[name] ? rpcs[name](args || {}) : fail("Туршилтын хувилбарт энэ үйлдэл байхгүй")),
  channel: () => channel,
  removeChannel: async () => {},
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    getUser: async () => ({ data: { user: session.user }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signInWithPassword: async () => ({ data: { session }, error: null }),
    signOut: async () => ({ error: null }),
  },
};
export const createClient = () => client;
