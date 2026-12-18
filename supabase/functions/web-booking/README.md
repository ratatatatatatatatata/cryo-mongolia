# web-booking — website booking with a QPay deposit

The public site's «Цаг захиалах» calls this function. Customers do not sign in.

1. `hold`: the database holds the chosen time for 15 minutes
   (`web_booking_hold`), then a QPay invoice is opened for the deposit
   (100,000₮, set per kind of visit in `web_booking_categories.deposit`).
2. The page shows the QR code and bank links and asks `check` every few
   seconds. QPay's callback hits the same check.
3. When QPay reports the money, `web_booking_paid` confirms the booking and
   writes the deposit on it (`bookings.deposit`, `bank = 'QPay'`).
   An unpaid hold is cancelled after 15 minutes and the time frees up.

## Setup (once)

1. Run `supabase/migrations/20261218150000_web_booking_qpay.sql` in the SQL editor
   (after `20261218120000_booking_source_registrar.sql`).
2. Add the function secrets (Dashboard → Edge Functions → Secrets):
   - `QPAY_USERNAME`, `QPAY_PASSWORD`, `QPAY_INVOICE_CODE` — from QPay
   - `QPAY_BASE_URL` — only if QPay gives an address other than `https://merchant.qpay.mn`
   - `ALLOWED_ORIGINS` — optional, defaults to the cryomongolia.mn addresses
3. Deploy without JWT verification, because QPay's callback carries no token:
   `supabase functions deploy web-booking --no-verify-jwt`

Without the QPay secrets the function answers "online payment unavailable"
and no time is held.
