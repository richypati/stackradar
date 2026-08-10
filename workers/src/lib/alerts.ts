import { type Env } from "./db";
import { analyzeDomain } from "./prober";
import { getTrackedSnapshot, setTrackedSnapshot, logStackChange } from "./db";

export function diffStacks(prev: string[], next: string[]): { added: string[]; removed: string[] } {
  const prevSet = new Set(prev);
  const nextSet = new Set(next);
  return {
    added: next.filter(t => !prevSet.has(t)),
    removed: prev.filter(t => !nextSet.has(t)),
  };
}

export async function checkTrackedDomainForChanges(
  env: Env,
  email: string,
  domain: string
): Promise<{ changed: boolean; added: string[]; removed: string[] }> {
  const prevRaw = await getTrackedSnapshot(env, email, domain);
  const hasBaseline = prevRaw !== null;
  const prev: string[] = prevRaw ? (JSON.parse(prevRaw) as string[]) : [];
  const analysis = await analyzeDomain(env, domain, true);
  const next = analysis.tech_stack.map(t => t.name);
  const { added, removed } = diffStacks(prev, next);
  const changed = hasBaseline && (added.length > 0 || removed.length > 0);
  await setTrackedSnapshot(env, email, domain, JSON.stringify(next));
  if (changed) {
    await logStackChange(env, email, domain, added, removed);
  }
  return { changed, added, removed };
}
