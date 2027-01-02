// Writes <output>/demo: the real admin page on demo/supabase-demo.js. Preview deployments only.
import fs from "node:fs";
import path from "node:path";

export function buildDemo(root, output) {
  const target = path.join(output, "demo");
  fs.mkdirSync(target, { recursive: true });
  for (const name of fs.readdirSync(root)) {
    const source = path.join(root, name);
    if (!/^[^/]+\.(js|css)$/.test(name)) continue;
    fs.writeFileSync(path.join(target, name), fs.readFileSync(source, "utf8").replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/\+esm/g, "./supabase-demo.js"));
  }
  fs.copyFileSync(path.join(root, "demo", "supabase-demo.js"), path.join(target, "supabase-demo.js"));
  // No project address or key reaches the demo, so it cannot write to a real database.
  fs.writeFileSync(path.join(target, "supabase-config.js"), 'window.CRYO_SUPABASE={url:"https://demo.invalid",anonKey:"demo"};\n');
  const html = fs.readFileSync(path.join(root, "admin.html"), "utf8")
    .replace(/<head>/i, '<head>\n<base href="/demo/">\n<meta name="robots" content="noindex">')
    .replace(/(src|href)="photos\//g, '$1="/photos/')
    .replace(/<body([^>]*)>/i, '<body$1>\n<div style="position:fixed;right:12px;bottom:12px;z-index:999;padding:8px 14px;border-radius:10px;background:#ffd65c;color:#1b1500;font:700 13px Manrope,sans-serif">Туршилтын хувилбар · бүх нэр, дүн зохиомол</div>');
  fs.writeFileSync(path.join(target, "index.html"), html);
}
