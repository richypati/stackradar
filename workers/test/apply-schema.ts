import { env } from "cloudflare:test";
import schema from "../schema.sql?raw";
import migration1 from "../migrations/0001_phase3_growth.sql?raw";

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
await runStatements(migration1);
