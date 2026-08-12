#!/usr/bin/env node
/**
 * One-time key rotation: hash any legacy PLAINTEXT API keys still stored in
 * api_keys.key so only SHA-256 hashes remain at rest.
 *
 * New keys are already stored hashed (see createApiKey). This backfills rows
 * created before that change. The `key` column is UNIQUE NOT NULL, so we write
 * the hash into it and add the display prefix into key_prefix.
 *
 * Usage:
 *   node scripts/rotate_api_keys.js --remote   # against Cloudflare D1 (stackradar-db)
 *   node scripts/rotate_api_keys.js            # against the local DB (DB_PATH or ./stackradar.db)
 */
const crypto = require('crypto');
const { execSync } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WORKERS_DIR = path.join(ROOT, 'workers');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const prefix8 = (s) => s.slice(0, 8); // stored without the ellipsis char

async function main() {
  const remote = process.argv.includes('--remote');
  let rows = [];

  if (remote) {
    const out = execSync(
      'npx wrangler d1 execute stackradar-db --remote --json --command "SELECT id, key FROM api_keys WHERE key_prefix IS NULL"',
      { cwd: WORKERS_DIR, encoding: 'utf8' }
    );
    const parsed = JSON.parse(out);
    rows = (parsed[0] && parsed[0].results) || [];
  } else {
    const Database = require('better-sqlite3');
    const dbPath = process.env.DB_PATH || path.join(ROOT, 'stackradar.db');
    if (!fs.existsSync(dbPath)) {
      console.log(`No local DB at ${dbPath} — nothing to do.`);
      return;
    }
    const db = new Database(dbPath);
    rows = db.prepare('SELECT id, key FROM api_keys WHERE key_prefix IS NULL').all();
    rows.__db = db;
  }

  // A SHA-256 hex hash is exactly 64 chars; anything else is legacy plaintext.
  const legacy = rows.filter((r) => typeof r.key === 'string' && r.key.length !== 64);
  if (legacy.length === 0) {
    console.log('No legacy plaintext keys to rotate.');
    return;
  }

  const stmts = legacy.map((r) => {
    const hash = sha256(r.key);
    const p = prefix8(r.key);
    return `UPDATE api_keys SET key = '${hash}', key_prefix = '${p}' WHERE id = ${r.id};`;
  });

  if (remote) {
    const tmp = path.join(os.tmpdir(), `rotate_keys_${process.pid}.sql`);
    fs.writeFileSync(tmp, stmts.join('\n'));
    try {
      execSync(`npx wrangler d1 execute stackradar-db --remote --file "${tmp}"`, { cwd: WORKERS_DIR, encoding: 'utf8' });
    } finally {
      fs.unlinkSync(tmp);
    }
  } else {
    const db = legacy.__db || new (require('better-sqlite3'))(process.env.DB_PATH || path.join(ROOT, 'stackradar.db'));
    const stmt = db.prepare('UPDATE api_keys SET key = ?, key_prefix = ? WHERE id = ?');
    for (const r of legacy) stmt.run(sha256(r.key), prefix8(r.key), r.id);
  }

  console.log(`Rotated ${legacy.length} legacy plaintext key(s) to SHA-256 hashes.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
