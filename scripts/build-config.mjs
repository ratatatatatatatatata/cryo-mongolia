/* ══════════════════════════════════════════════════════════════
   Writes supabase-config.js from environment variables at build time.

   This is a plain static site, so nothing injects env vars into the
   browser on its own — Vercel only exposes them to the build command.
   Run by `vercel.json` → buildCommand, and by the Pages workflow.

   Reads (first match wins):
     SUPABASE_url          | SUPABASE_URL          | VITE_SUPABASE_URL
     SUPABASE_anon_public  | SUPABASE_ANON_KEY     | VITE_SUPABASE_ANON_KEY

   If neither is set the committed file is left untouched, so local
   development and forks keep working.
   ══════════════════════════════════════════════════════════════ */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "supabase-config.js");

const pick = (...names) => {
  for (const n of names) {
    const v = process.env[n];
    if (v && v.trim()) return v.trim();
  }
  return "";
};

// Cryo is still using the previous production database. These scoped aliases
// preserve it without destroying the separately staged generic settings.
const isVercelProduction = process.env.VERCEL_ENV === 'production';
const liveUrl = isVercelProduction ? pick("CRYO_CURRENT_SUPABASE_URL") : "";
const liveKey = isVercelProduction ? pick("CRYO_CURRENT_SUPABASE_ANON") : "";
const usePinnedLive = Boolean(liveUrl || liveKey);
if (usePinnedLive && (!liveUrl || !liveKey)) {
  console.error("[build-config] Refusing an incomplete Cryo live-database override.");
  process.exit(1);
}
const url = liveUrl || pick("SUPABASE_url", "SUPABASE_URL", "VITE_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL");
const key = liveKey || pick(
  "SUPABASE_anon_public",
  "SUPABASE_ANON_KEY",
  "SUPABASE_ANON_PUBLIC",
  "VITE_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
);

// Protect the existing registered Cryo production database. A future DB migration
// needs its own reconciliation and explicit update to this gate.
if (isVercelProduction ||
    (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'ratatatatatatatatata/cryo-mongolia')) {
  const expected = 'nbgmjcrqmzsohqnelcpz.supabase.co';
  let actual = '';
  try { const parsed = new URL(url); if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port && parsed.pathname === '/') actual = parsed.hostname; } catch {}
  if (actual !== expected || !key) {
    console.error('[build-config] Refusing production build: the current Cryo database URL and browser key must be supplied.');
    process.exit(1);
  }
}

if (!url || !key) {
  console.warn(
    "[build-config] SUPABASE_url / SUPABASE_anon_public not set — keeping the committed supabase-config.js.",
  );
  console.warn("[build-config] url:", url ? "set" : "MISSING", "· key:", key ? "set" : "MISSING");
  process.exit(0);
}

if (usePinnedLive) {
  let claim;
  try { claim = JSON.parse(Buffer.from(key.split('.')[1] || '', 'base64url').toString('utf8')); } catch {}
  if (claim?.role !== 'anon' || claim?.ref !== 'nbgmjcrqmzsohqnelcpz') {
    console.error('[build-config] Refusing a non-public or wrong-project Cryo browser credential.');
    process.exit(1);
  }
  console.log('[build-config] Verified existing Cryo backend; separately staged settings preserved.');
}

/* a service_role key must never reach the browser */
try {
  const claims = JSON.parse(Buffer.from(key.split(".")[1] || "", "base64").toString("utf8"));
  if (claims?.ref && new URL(url).hostname !== claims.ref + '.supabase.co') {
    console.error('[build-config] Refusing mismatched Supabase project and browser key.');
    process.exit(1);
  }
  if (claims && claims.role && claims.role !== "anon") {
    console.error(
      `[build-config] refusing to publish a "${claims.role}" key. Use the anon / public key.`,
    );
    process.exit(1);
  }
} catch {
  /* newer publishable keys are not JWTs — nothing to inspect */
}

const out = `/* ══════════════════════════════════════════════════════════════
   °CRYO Mongolia — Supabase connection
   GENERATED AT BUILD TIME from SUPABASE_url / SUPABASE_anon_public.
   Edit those environment variables, not this file.
   The anon key is publishable; Row Level Security protects the data.
   ══════════════════════════════════════════════════════════════ */
window.CRYO_SUPABASE = {
  url: ${JSON.stringify(url)},
  anonKey: ${JSON.stringify(key)},
};
window.CRYO_ENABLE_VISIT_MONEY = ${process.env.CRYO_ENABLE_VISIT_MONEY === 'true'};
window.CRYO_ENABLE_SHIFT_OPS = ${process.env.CRYO_ENABLE_SHIFT_OPS === 'true'};
`;

fs.writeFileSync(target, out);
console.log(`[build-config] wrote supabase-config.js → ${url} (key ${key.length} chars)`);
