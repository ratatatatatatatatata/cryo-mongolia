/* Website booking with a QPay deposit.

   POST { action: "hold", category, starts_at, name, phone }
        → first booking for this phone: holds the time for 15 minutes and opens a
          QPay invoice for 100 000₮
          → { ref, amount, label, booked_date, booked_time, expires_at, qr_image, qr_text, short_url, urls }
        → this phone paid the 100 000₮ before: confirmed at once, nothing to pay
          → { ref, amount: 0, free: true, status: "paid", booking_status: "confirmed", label, booked_date, booked_time }
   POST { action: "check", ref }
        → asks QPay whether the invoice is paid; if so the booking is confirmed
        → { ref, status: pending|paid|expired|failed, booking_status, booked_date, booked_time }
   POST { action: "org", category, starts_at, organization, name, phone, headcount, note }
        → an organization's booking for its staff; no deposit, staff confirm it
        → { ref, organization, headcount, label, booked_date, booked_time }
   GET/POST ?callback=1&ref=…   (QPay's callback) → same check, answers "SUCCESS"

   Customers do not sign in. Every write runs through the database functions
   web_booking_* with the service role; the QPay login stays in this
   function's secrets: QPAY_USERNAME, QPAY_PASSWORD, QPAY_INVOICE_CODE
   (and QPAY_BASE_URL if QPay gives another address).
   Deploy without JWT verification (QPay's callback carries none):
     supabase functions deploy web-booking --no-verify-jwt */
import { createClient } from "npm:@supabase/supabase-js@2";
import { qpayConfig, qpayClient, paidAmount, firstPaymentId } from "./qpay.js";

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") || "https://www.cryomongolia.mn,https://cryomongolia.mn")
  .split(",").map((o) => o.trim()).filter(Boolean);
function cors(request: Request) {
  const origin = request.headers.get("origin") || "";
  const allowed = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || /\.vercel\.app$/.test(origin);
  return {
    "access-control-allow-origin": allowed ? origin : ALLOWED_ORIGINS[0],
    "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    vary: "origin",
  };
}
const reply = (request: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(request), "content-type": "application/json; charset=utf-8" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cfg = qpayConfig(Deno.env.toObject());
const qpay = qpayClient(cfg);

// a small per-instance brake on repeated holds from one address
const recent = new Map<string, number[]>();
function tooMany(ip: string) {
  const now = Date.now(), list = (recent.get(ip) || []).filter((t) => now - t < 10 * 60000);
  list.push(now); recent.set(ip, list);
  return list.length > 8;
}

async function check(ref: string) {
  const { data: row, error } = await db.rpc("web_booking_get", { p_ref: ref });
  if (error) throw error;
  if (!row) return null;
  if (!row.invoice_id) return row;
  // An expired hold is still asked for a day: the QPay invoice stays payable after
  // our 15 minutes, and a late payment must be recorded, not lost.
  const lateWindow = row.status === "expired" && Date.parse(row.expires_at) > Date.now() - 24 * 3600000;
  if (row.status !== "pending" && !lateWindow) return row;
  const result = await qpay.check(row.invoice_id);
  const paid = paidAmount(result);
  if (paid >= row.amount) {
    const { data, error: payError } = await db.rpc("web_booking_paid", { p_ref: ref, p_paid_amount: paid, p_payment_id: firstPaymentId(result) || null });
    if (payError) throw payError;
    return data;
  }
  if (lateWindow) return row;
  await db.rpc("web_booking_expire");
  const { data: again } = await db.rpc("web_booking_get", { p_ref: ref });
  return again || row;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(request) });
  const url = new URL(request.url);

  if (url.searchParams.get("callback")) {
    const ref = url.searchParams.get("ref") || "";
    try { await check(ref); } catch (e) { console.error("[web-booking] callback", ref, e); }
    return new Response("SUCCESS", { status: 200 });
  }
  if (request.method !== "POST") return reply(request, 405, { error: "POST only" });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return reply(request, 400, { error: "JSON биш байна." }); }

  if (body.action === "check") {
    try {
      const row = await check(String(body.ref || ""));
      return row ? reply(request, 200, row) : reply(request, 404, { error: "Захиалга олдсонгүй." });
    } catch (e) {
      console.error("[web-booking] check", e);
      return reply(request, 502, { error: "Төлбөрийг шалгаж чадсангүй. Түр хүлээгээд дахин оролдоно уу." });
    }
  }

  if (body.action === "org") {
    if (tooMany(request.headers.get("x-forwarded-for") || "?")) return reply(request, 429, { error: "Хэт олон оролдлого. Түр хүлээнэ үү." });
    const { data, error } = await db.rpc("web_org_booking", { p: {
      category: body.category, starts_at: body.starts_at, organization: body.organization, name: body.name,
      phone: body.phone, headcount: body.headcount, note: body.note } });
    if (error) {
      const taken = error.code === "23P01";
      return reply(request, taken ? 409 : 400, { error: taken ? "Энэ цаг дөнгөж захиалагдлаа. Өөр цаг сонгоно уу." : error.message });
    }
    return reply(request, 200, data);
  }

  if (body.action === "hold") {
    if (tooMany(request.headers.get("x-forwarded-for") || "?")) return reply(request, 429, { error: "Хэт олон оролдлого. Түр хүлээнэ үү." });
    const { data: hold, error } = await db.rpc("web_booking_hold", { p: {
      category: body.category, starts_at: body.starts_at, name: body.name, phone: body.phone } });
    if (error) {
      const taken = error.code === "23P01";
      return reply(request, taken ? 409 : 400, { error: taken ? "Энэ цаг дөнгөж захиалагдлаа. Өөр цаг сонгоно уу." : error.message });
    }
    // paid the 100 000₮ on an earlier booking: nothing to pay now
    if (hold.free) return reply(request, 200, hold);
    if (!cfg.ready) {
      await db.rpc("web_booking_fail", { p_ref: hold.ref });
      return reply(request, 503, { error: "Онлайн төлбөр түр ажиллахгүй байна. Утсаар холбогдоно уу." });
    }
    try {
      const invoice = await qpay.invoice({
        ref: hold.ref, amount: hold.amount,
        description: `Cryo Mongolia урьдчилгаа ${hold.ref} ${hold.booked_date} ${hold.booked_time}`.slice(0, 255),
        callbackUrl: `${SUPABASE_URL}/functions/v1/web-booking?callback=1&ref=${encodeURIComponent(hold.ref)}`,
      });
      await db.rpc("web_booking_invoice", { p_ref: hold.ref, p_invoice_id: invoice.invoice_id, p_qr_text: invoice.qr_text, p_short_url: invoice.qPay_shortUrl || null });
      return reply(request, 200, { ...hold, qr_image: invoice.qr_image, qr_text: invoice.qr_text, short_url: invoice.qPay_shortUrl, urls: invoice.urls || [] });
    } catch (e) {
      console.error("[web-booking] invoice", hold.ref, e);
      await db.rpc("web_booking_fail", { p_ref: hold.ref });
      return reply(request, 502, { error: "QPay нэхэмжлэл үүсгэж чадсангүй. Дахин оролдоно уу." });
    }
  }
  return reply(request, 400, { error: "Үйлдэл буруу." });
});
