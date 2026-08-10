import { env } from "cloudflare:test";
import schema from "../schema.sql?raw";

async function runStatements(sql: string) {
  const statements = sql
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const statement of statements) {
    await env.DB.prepare(statement).run();
  }
}

await runStatements(schema);

const keysRow = (await env.DB.prepare("SELECT COUNT(*) as count FROM api_keys").first()) as { count: number };
if (keysRow.count === 0) {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  await env.DB.prepare(
    `INSERT INTO api_keys (user_email, key, tier, monthly_quota, current_usage, reset_at)
     VALUES ('demo@stackradar.io', 'sr_live_demo_sandbox_8888', 'pro', 100000, 1420, ?)`
  )
    .bind(d.toISOString())
    .run();
}
