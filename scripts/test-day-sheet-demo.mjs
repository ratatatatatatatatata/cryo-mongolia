// Boots the real admin.js against the in-memory demo data and saves a visit, as staff would.
//   CRYO_JSDOM_MODULE=… node scripts/test-day-sheet-demo.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDemo } from "./build-demo.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cryo-demo-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"module"}');
buildDemo(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), out);
const site = path.join(out, "demo");
const spec = process.env.CRYO_JSDOM_MODULE;
const { JSDOM } = await import(spec ? pathToFileURL(spec).href : "jsdom");
const html = fs.readFileSync(path.join(site, "index.html"), "utf8").replace(/<script[^>]*src=[^>]*><\/script>/g, "");
const dom = new JSDOM(html, { url: "https://demo.test/demo/", pretendToBeVisual: true });
const { window } = dom;
window.CRYO_SUPABASE = { url: "https://demo.invalid", anonKey: "demo" };
window.HTMLElement.prototype.scrollIntoView = () => {};
window.matchMedia ||= () => ({ matches: false, addEventListener() {}, addListener() {} });
window.scrollTo = () => {};
window.HTMLDialogElement.prototype.close = window.HTMLDialogElement.prototype.showModal = () => {};
for (const key of Object.getOwnPropertyNames(window)) if (!(key in globalThis)) { try { globalThis[key] = window[key]; } catch {} }
for (const key of ["window", "document", "Event", "CustomEvent", "navigator", "location"]) Object.defineProperty(globalThis, key, { value: key === "window" ? window : window[key], configurable: true });
const errors = [];
process.on("unhandledRejection", (e) => errors.push(e));
await import(pathToFileURL(path.join(site, "admin.js")).href);
window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
await new Promise((r) => setTimeout(r, 400));
assert.deepEqual(errors.map((e) => e.stack || String(e)), []);
const $ = (q) => document.querySelector(q);
assert.equal($(".view.on")?.dataset.panel, "day", "staff land on the day sheet");
assert.ok($("#navMore").contains($("#navReports")));
assert.equal(document.querySelectorAll(".ds-booked button").length, 2);
assert.equal(document.querySelectorAll("#dsBody tr").length, 3);
const rows = () => document.querySelectorAll("#dsBody tr").length;
// walk-in with a discount
$("#dsName").value = "Шинэ Хүн"; $('.ds-device[data-slug="ledpro"]').click();
const off = $(".ds-line select"); off.value = "50"; off.dispatchEvent(new Event("change"));
$("#dsStaff").value = "1"; $('[data-pay="khan"]').click(); $("#dsForm").dispatchEvent(new Event("submit", { cancelable: true }));
await new Promise((r) => setTimeout(r, 60));
assert.match($("#dsStatus").textContent, /хадгалагдлаа/); assert.equal(rows(), 4);
// booked visit
$(".ds-booked button").click(); $('[data-pay="golomt"]').click(); $("#dsForm").dispatchEvent(new Event("submit", { cancelable: true }));
await new Promise((r) => setTimeout(r, 60));
assert.match($("#dsStatus").textContent, /Номин хадгалагдлаа/); assert.equal(rows(), 5, "two booked devices are one row"); assert.equal(document.querySelectorAll(".ds-booked button").length, 1);
// package
$("#dsName").value = "Сараа"; $("#dsPhone").value = "99000003"; $('.ds-device[data-slug="cryocabin"]').click();
const pack = $(".ds-line select"); assert.ok([...pack.options].some((o) => /7 үлдсэн/.test(o.text))); pack.value = "pkg:1"; pack.dispatchEvent(new Event("change"));
$("#dsForm").dispatchEvent(new Event("submit", { cancelable: true })); await new Promise((r) => setTimeout(r, 60));
assert.equal(rows(), 6); assert.ok($(".ds-pack"));
// three devices, a discount, two banks
const wait = () => new Promise((r) => setTimeout(r, 60));
const submit = async () => { $("#dsForm").dispatchEvent(new Event("submit", { cancelable: true })); await wait(); };
const row = (name) => [...document.querySelectorAll("#dsBody tr")].find((tr) => tr.textContent.includes(name));
$("#dsName").value = "Гурван Төхөөрөмж";
for (const slug of ["cryocabin", "oxypro", "ledpro"]) $(`.ds-device[data-slug="${slug}"]`).click();
const half = document.querySelectorAll(".ds-line select")[1]; half.value = "50"; half.dispatchEvent(new Event("change"));
$('[data-pay="split"]').click();
for (const [bank, sum] of [["golomt", "150000"], ["cash", "50000"]]) { const i = $(`[data-split="${bank}"]`); i.value = sum; i.dispatchEvent(new Event("input")); }
await submit();
assert.match(row("Гурван Төхөөрөмж").textContent, /150,000.*50,000/); assert.equal(rows(), 7);
// correct it: all of it came by Khan; the row changes in place and so does the day's total
const received = () => $("#dsFoot").textContent.match(/Орсон мөнгө ₮([\d,]+)/)[1];
const before = received();
row("Гурван Төхөөрөмж").querySelector("button").click(); $('[data-pay="khan"]').click(); await submit();
assert.match(row("Гурван Төхөөрөмж").textContent, /200,000/); assert.equal(rows(), 7); assert.equal(received(), before);
// Golomt 140,000 + 180,000 (booked), Khan 120,000 + 30,000 + 200,000
assert.equal(before, "670,000");
assert.deepEqual(errors.map(String), []);
console.log("PASS demo: real admin.js boots, staff land on the day sheet, walk-in, booking and package saved");
process.exit(0);
