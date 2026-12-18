/* QPay merchant API v2: token, invoice, payment check.
   Plain JS with an injectable fetch so it runs in Deno and in Node tests. */

export function qpayConfig(env) {
  const cfg = {
    base: (env.QPAY_BASE_URL || "https://merchant.qpay.mn").replace(/\/+$/, ""),
    username: env.QPAY_USERNAME || "",
    password: env.QPAY_PASSWORD || "",
    invoiceCode: env.QPAY_INVOICE_CODE || "",
  };
  cfg.ready = Boolean(cfg.username && cfg.password && cfg.invoiceCode);
  return cfg;
}

/* the amount QPay reports as paid for an invoice */
export function paidAmount(check) {
  const rows = Array.isArray(check?.rows) ? check.rows : [];
  const fromRows = rows.filter((r) => String(r.payment_status || "").toUpperCase() === "PAID")
    .reduce((sum, r) => sum + Number(r.payment_amount || 0), 0);
  return Math.max(fromRows, rows.length ? 0 : Number(check?.paid_amount || 0));
}

export function firstPaymentId(check) {
  const row = (check?.rows || []).find((r) => String(r.payment_status || "").toUpperCase() === "PAID");
  return row ? String(row.payment_id || "") : "";
}

export function qpayClient(cfg, fetchImpl = fetch) {
  let token = null, until = 0;
  async function call(path, body, auth) {
    const res = await fetchImpl(cfg.base + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!res.ok) throw new Error(`QPay ${path} ${res.status}: ${data?.message || data?.error || text}`.slice(0, 300));
    return data;
  }
  async function bearer() {
    if (token && Date.now() < until) return "Bearer " + token;
    const basic = "Basic " + btoa(`${cfg.username}:${cfg.password}`);
    const data = await call("/v2/auth/token", null, basic);
    token = data.access_token;
    until = Date.now() + Math.max(60, Number(data.expires_in || 600) - 60) * 1000;
    return "Bearer " + token;
  }
  return {
    async invoice({ ref, amount, description, receiver, callbackUrl }) {
      return call("/v2/invoice", {
        invoice_code: cfg.invoiceCode, sender_invoice_no: ref, invoice_receiver_code: receiver || "terminal",
        invoice_description: description, amount, callback_url: callbackUrl,
      }, await bearer());
    },
    async check(invoiceId) {
      return call("/v2/payment/check", { object_type: "INVOICE", object_id: invoiceId, offset: { page_number: 1, page_limit: 100 } }, await bearer());
    },
  };
}
