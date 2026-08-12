// CRM integration adapters (HubSpot + Salesforce).
//
// Provider-agnostic push helper with per-provider URL/header mapping:
//   - hubspot:    POST https://api.hubapi.com/crm/v3/objects/{objectType}
//                 body { properties: <payload> }  (Bearer private-app token)
//   - salesforce: POST https://{instance}/services/data/v60.0/sobjects/{objectType}
//                 body <payload>                  (Bearer access token)
//
// Tokens are never logged. Missing credentials fail fast with a provider
// message so callers can surface a non-fatal 502 without touching the network.

export type CrmProvider = "hubspot" | "salesforce";

export interface CrmPayload {
  domain: string;
  status: string;
  tech_count: number;
  total_cost_usd: number;
  budget_tier: string;
  security_grade: string;
  scanned_at: string;
}

export interface CrmConfig {
  objectType: string;
  token?: string;
  /** HubSpot base URL override (default https://api.hubapi.com). Test-only. */
  baseUrl?: string;
  /** Salesforce instance host, optionally with a scheme (defaults to https). */
  instance?: string;
  payload?: CrmPayload;
}

export interface CrmResult {
  success: boolean;
  status: number;
}

// Credentials read from the Worker env for the integration routes.
export interface IntegrationsEnv {
  HUBSPOT_API_KEY?: string;
  HUBSPOT_API_URL?: string;
  SALESFORCE_TOKEN?: string;
  SALESFORCE_INSTANCE?: string;
}

const HUBSPOT_API_URL = "https://api.hubapi.com";
const SALESFORCE_API_VERSION = "v60.0";
const REQUEST_TIMEOUT_MS = 10000;

// Flatten an analysis result into the canonical CRM payload consumed by both
// providers: domain, status, tech_count, total_cost_usd, budget_tier,
// security grade, scanned_at.
export function mapAnalysisToCrmPayload(analysis: Record<string, unknown>): CrmPayload {
  const source = analysis && typeof analysis === "object" ? analysis : {};
  const securityAudit =
    source.security_audit && typeof source.security_audit === "object"
      ? (source.security_audit as Record<string, unknown>)
      : {};
  return {
    domain: String(source.domain ?? ""),
    status: String(source.status ?? ""),
    tech_count: Number(source.tech_count ?? 0),
    total_cost_usd: Number(source.total_cost_usd ?? 0),
    budget_tier: String(source.budget_tier ?? ""),
    security_grade: String(securityAudit.grade ?? ""),
    scanned_at: String(source.scanned_at ?? ""),
  };
}

// Per-provider credential validation. Returns an error message when the
// provider cannot be configured, otherwise null.
export function credentialsError(
  provider: CrmProvider,
  creds: { token?: string; instance?: string },
): string | null {
  if (provider === "hubspot") {
    if (!creds.token) return "HubSpot API key is not configured (set HUBSPOT_API_KEY).";
    return null;
  }
  if (!creds.token) return "Salesforce access token is not configured (set SALESFORCE_TOKEN).";
  if (!creds.instance) return "Salesforce instance is not configured (set SALESFORCE_INSTANCE).";
  return null;
}

// Build the outbound provider request (URL, headers, body) without performing
// the fetch. Exported for in-process unit testing of the mapping.
export function providerRequest(
  provider: CrmProvider,
  config: CrmConfig,
): { url: string; headers: Record<string, string>; body: unknown } {
  const objectType = String(config.objectType || "").trim();
  if (provider === "hubspot") {
    const base = (config.baseUrl || HUBSPOT_API_URL).replace(/\/+$/, "");
    return {
      url: `${base}/crm/v3/objects/${encodeURIComponent(objectType)}`,
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: { properties: config.payload },
    };
  }
  if (provider === "salesforce") {
    if (!config.instance) throw new Error("Salesforce instance is not configured (set SALESFORCE_INSTANCE).");
    const origin = /^https?:\/\//.test(config.instance)
      ? config.instance.replace(/\/+$/, "")
      : `https://${config.instance.replace(/\/+$/, "")}`;
    return {
      url: `${origin}/services/data/${SALESFORCE_API_VERSION}/sobjects/${encodeURIComponent(objectType)}`,
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: config.payload,
    };
  }
  throw new Error(`Unsupported CRM provider: ${provider}`);
}

async function safeJsonMessage(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as unknown;
    if (json && typeof json === "object") {
      const arr = Array.isArray(json) ? json : [json];
      const first = arr[0] as Record<string, unknown> | undefined;
      if (first && typeof first === "object" && typeof first.message === "string") return first.message;
      if (typeof (json as Record<string, unknown>).message === "string") {
        return (json as Record<string, unknown>).message as string;
      }
    }
  } catch {
    // provider body was not JSON; fall through to the generic message
  }
  return "";
}

function providerErrorMessage(provider: string, status: number, providerMsg: string): string {
  return providerMsg ? `${provider} returned ${status}: ${providerMsg}` : `${provider} returned status ${status}`;
}

// Provider-agnostic push. Throws a provider message on missing credentials or a
// non-2xx response so callers can return a non-fatal 502. Never logs tokens.
export async function pushToCrm(
  provider: CrmProvider,
  payload: CrmPayload,
  config: CrmConfig,
): Promise<CrmResult> {
  const credError = credentialsError(provider, { token: config.token, instance: config.instance });
  if (credError) throw new Error(credError);

  const { url, headers, body } = providerRequest(provider, { ...config, payload });
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(providerErrorMessage(provider, res.status, await safeJsonMessage(res)));
  }
  return { success: true, status: res.status };
}
