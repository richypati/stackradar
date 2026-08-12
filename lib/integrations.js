// CRM integration adapters (HubSpot + Salesforce).
//
// Provider-agnostic push helper with per-provider URL/header mapping:
//   - hubspot:   POST https://api.hubapi.com/crm/v3/objects/{objectType}
//                body { properties: <payload> }  (Bearer private-app token)
//   - salesforce: POST https://{instance}/services/data/v60.0/sobjects/{objectType}
//                body <payload>                  (Bearer access token)
//
// Tokens are never logged. Missing credentials fail fast with a provider
// message so callers can surface a non-fatal 502 without touching the network.

const HUBSPOT_API_URL = 'https://api.hubapi.com';
const SALESFORCE_API_VERSION = 'v60.0';
const REQUEST_TIMEOUT_MS = 10000;

// Flatten an analysis result into the canonical CRM payload consumed by both
// providers: domain, status, tech_count, total_cost_usd, budget_tier,
// security grade, scanned_at.
function mapAnalysisToCrmPayload(analysis) {
  const source = analysis && typeof analysis === 'object' ? analysis : {};
  const securityAudit =
    source.security_audit && typeof source.security_audit === 'object' ? source.security_audit : {};
  return {
    domain: String(source.domain ?? ''),
    status: String(source.status ?? ''),
    tech_count: Number(source.tech_count ?? 0),
    total_cost_usd: Number(source.total_cost_usd ?? 0),
    budget_tier: String(source.budget_tier ?? ''),
    security_grade: String(securityAudit.grade ?? ''),
    scanned_at: String(source.scanned_at ?? '')
  };
}

// Per-provider credential validation. Returns an error message when the
// provider cannot be configured, otherwise null.
function credentialsError(provider, creds) {
  if (provider === 'hubspot') {
    if (!creds || !creds.token) return 'HubSpot API key is not configured (set HUBSPOT_API_KEY).';
    return null;
  }
  if (!creds || !creds.token) return 'Salesforce access token is not configured (set SALESFORCE_TOKEN).';
  if (!creds || !creds.instance) return 'Salesforce instance is not configured (set SALESFORCE_INSTANCE).';
  return null;
}

// Build the outbound provider request (URL, headers, body) without performing
// the fetch. Exported for in-process unit testing of the mapping.
function providerRequest(provider, config) {
  const objectType = String(config.objectType || '').trim();
  if (provider === 'hubspot') {
    const base = String(config.baseUrl || HUBSPOT_API_URL).replace(/\/+$/, '');
    return {
      url: `${base}/crm/v3/objects/${encodeURIComponent(objectType)}`,
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: { properties: config.payload }
    };
  }
  if (provider === 'salesforce') {
    const instance = config.instance;
    if (!instance) throw new Error('Salesforce instance is not configured (set SALESFORCE_INSTANCE).');
    const origin = /^https?:\/\//.test(instance)
      ? instance.replace(/\/+$/, '')
      : `https://${instance.replace(/\/+$/, '')}`;
    return {
      url: `${origin}/services/data/${SALESFORCE_API_VERSION}/sobjects/${encodeURIComponent(objectType)}`,
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: config.payload
    };
  }
  throw new Error(`Unsupported CRM provider: ${provider}`);
}

async function safeJsonMessage(res) {
  try {
    const json = await res.json();
    if (json && typeof json === 'object') {
      const arr = Array.isArray(json) ? json : [json];
      const first = arr[0];
      if (first && typeof first === 'object' && typeof first.message === 'string') return first.message;
      if (typeof json.message === 'string') return json.message;
    }
  } catch (e) {
    // provider body was not JSON; fall through to the generic message
  }
  return '';
}

function providerErrorMessage(provider, status, providerMsg) {
  return providerMsg ? `${provider} returned ${status}: ${providerMsg}` : `${provider} returned status ${status}`;
}

// Provider-agnostic push. Throws a provider message on missing credentials or a
// non-2xx response so callers can return a non-fatal 502. Never logs tokens.
async function pushToCrm(provider, payload, config) {
  const creds = config || {};
  const credError = credentialsError(provider, { token: creds.token, instance: creds.instance });
  if (credError) throw new Error(credError);

  const { url, headers, body } = providerRequest(provider, { ...creds, payload });
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok) {
    throw new Error(providerErrorMessage(provider, res.status, await safeJsonMessage(res)));
  }
  return { success: true, status: res.status };
}

module.exports = {
  mapAnalysisToCrmPayload,
  credentialsError,
  providerRequest,
  pushToCrm,
  HUBSPOT_API_URL,
  SALESFORCE_API_VERSION
};
