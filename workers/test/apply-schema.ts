import { env } from "cloudflare:test";
import schema from "../schema.sql?raw";

const statements = schema
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

for (const statement of statements) {
  await env.DB.prepare(statement).run();
}
