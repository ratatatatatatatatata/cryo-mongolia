import { buildSkinbolic } from './build-skinbolic.mjs';
import { buildDemo } from './build-demo.mjs';
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "_site");

const publicFiles = [
  "index.html",
  "assistant.html",
  "skinbolic.html",
  "skinbolic.js",
  "skinbolic-translations.js",
  "index.css",
  "index.js",
  "public-typography.css",
  "site-intro.css",
  "site-intro.js",
  "anatomy-viewer.js",
  "anatomy-viewer.css",
  "home-layout.css",
  "public-copy.js",
  "public-device-copy.js",
  "public-ui-copy.js",
  "public-i18n.js",
  "public-i18n.css",
  "logo.svg",
  "shared.css",
  "cryo3d.js",
  "data.js",
  "auth.js",
  "privacy.html",
  "data-deletion.html",
  "admin.html",
  "admin.css",
  "admin.js",
  "admin-guide.js",
  "package-workspace.js",
  "package-customers.js",
  "name-search.js",
  "staff-assistant.js",
  "customer-picker.js",
  "day-sheet.js",
  "booking-time.js",
  "booking-groups.js",
  "booking-packages.js",
  "sports-teams.js",
  "gift-cards.js",
  "excel-export.js",
  "admin-excel.js",
  "cabin.html",
  "hub.html",
  "ledpro.html",
  "oxypro.html",
  "xcryo.html",
  "supabase-config.js",
];

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const relativePath of publicFiles) {
  const source = path.join(root, relativePath);
  if (!fs.existsSync(source)) throw new Error(`Required public file is missing: ${relativePath}`);
  fs.copyFileSync(source, path.join(output, relativePath));
}

fs.cpSync(path.join(root, "photos"), path.join(output, "photos"), {
  recursive: true,
  filter(source) {
    if (fs.statSync(source).isDirectory()) return true;
    return /\.(png|webp|jpe?g)$/i.test(source);
  },
});

await buildSkinbolic(output);
// A practice copy of the admin page with invented data; never part of production.
if (process.env.VERCEL_ENV === "preview" || process.env.CRYO_DEMO === "1") buildDemo(root, output);

const forbidden = ["supabase", "scripts", ".git", ".github", ".private-backup", "node_modules"];
for (const relativePath of forbidden) {
  if (fs.existsSync(path.join(output, relativePath))) throw new Error(`Forbidden path reached public output: ${relativePath}`);
}

console.log(`[build-public] staged ${publicFiles.length} files and public images only`);
