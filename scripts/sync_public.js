// scripts/sync_public.js — recursive one-way sync with --check mode
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "workers", "public");
const DST = path.join(ROOT, "public");
const checkOnly = process.argv.includes("--check");

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [path.relative(SRC, p)];
  });
}
function hash(file) {
  return require("crypto").createHash("sha1").update(fs.readFileSync(file)).digest("hex");
}
const diffs = [];
for (const rel of walk(SRC)) {
  const a = path.join(SRC, rel), b = path.join(DST, rel);
  if (!fs.existsSync(b) || hash(a) !== hash(b)) diffs.push(rel);
}
for (const rel of walk(DST)) {
  if (!fs.existsSync(path.join(SRC, rel))) diffs.push(`ONLY-IN-EXPRESS: ${rel}`);
}
if (diffs.length === 0) { console.log("✅ public/ and workers/public are in sync"); process.exit(checkOnly ? 0 : 0); }
if (checkOnly) { console.error("❌ Frontend drift detected:\n" + diffs.join("\n")); process.exit(1); }
// sync mode: copy SRC files over DST, remove DST-only files
for (const rel of walk(SRC)) fs.copyFileSync(path.join(SRC, rel), path.join(DST, rel));
console.log(`✅ Synced ${diffs.length} file(s) to public/`);
