/**
 * Pluggable visitor enrichment with graceful degradation and a hard
 * no-fabrication rule.
 *
 * Modes (read from `ENRICHMENT_MODE`):
 *   - `none`    (default): never touches the network; returns { source: "none" }.
 *   - `rdns`    best-effort reverse DNS via dns.google. A company is only ever
 *               reported when the PTR hostname unambiguously looks like an
 *               organization's hostname (e.g. `webmail.example.com`). Generic
 *               ISP / IP-derived PTRs (e.g. `c-73-1-2-3.hsd1.ca.comcast.net`)
 *               are rejected — we never invent a company from an ambiguous PTR.
 *   - `provider` POSTs `{ ip }` to `ENRICHMENT_PROVIDER_URL` with
 *               `Authorization: Bearer ENRICHMENT_PROVIDER_TOKEN` and reads
 *               `{ company?, domain? }` from the JSON response.
 *
 * Every failure path degrades to `{ source: "none" }` and NEVER throws. The
 * provider token and any PTR we could not confidently interpret are never
 * logged or stored.
 */

export type EnrichmentSource = "rdns" | "provider" | "none";

export interface EnrichmentConfig {
  ENRICHMENT_MODE?: string;
  ENRICHMENT_PROVIDER_URL?: string;
  ENRICHMENT_PROVIDER_TOKEN?: string;
}

export interface EnrichmentResult {
  company?: string;
  domain?: string;
  source: EnrichmentSource;
}

const PTR_TIMEOUT_MS = 5000;
const PROVIDER_TIMEOUT_MS = 5000;

// TLDs that can never denote an organization (reserved / non-corporate).
const NON_CORPORATE_TLDS = new Set([
  "arpa", "local", "internal", "lan", "home", "test", "invalid", "onion",
  "localhost", "example", "localdomain", "intra", "corp", "cloud",
]);

// Well-known consumer ISP registered domains. Rejecting these stops us from
// presenting an ISP's reverse hostname as a company. Best-effort and
// conservative: a false "none" is always safer than a fabricated company.
const ISP_REGISTERED_DOMAINS = new Set([
  "comcast.net", "rr.com", "xfinity.com", "att.net", "verizon.net", "charter.net",
  "spectrum.com", "cox.net", "sbcglobal.net", "centurylink.net", "qwest.net",
  "aol.com", "optimum.net", "optonline.net", "timewarnercable.com", "earthlink.net",
  "frontiernet.net", "suddenlink.net", "mediacombb.net", "wideopenwest.com",
  "bell.ca", "telus.net", "rogers.com", "shaw.ca", "videotron.ca",
  "optusnet.com.au", "telstra.net", "bigpond.com",
  "btinternet.com", "virginmedia.com", "sky.com", "tiscali.co.uk",
  "free.fr", "orange.fr", "wanadoo.fr", "sfr.fr",
  "telenet.be", "ziggo.nl", "kpn.nl", "swisscom.com",
  "t-mobile.net", "vodafone.net", "telekom.de", "t-ipconnect.de", "telefonica.net",
  "telecomitalia.it", "tim.it", "fastwebnet.it",
  "ntt.com", "ocn.ne.jp", "au-net.ne.jp", "biglobe.ne.jp", "so-net.ne.jp",
  "iij.ad.jp", "ucom.ne.jp", "home.ne.jp",
  "netvigator.com", "hknet.com", "singnet.com.sg", "starhub.net.sg",
  "maxis.net.my", "tm.net.my", "unifi.net.my",
  "comhem.se", "telia.com", "telenor.se", "teliasonera.net",
]);

// Second-level labels under ccTLDs (e.g. `example.co.uk` is registrable).
const SECOND_LEVEL_CCTLD = new Set([
  "co", "com", "org", "net", "gov", "ac", "id", "go", "or", "ne", "edu", "gen",
]);

// A label is "IP-derived" (reverse-DNS tokens, not words) when it encodes an
// octet range: `73-1-2-3`, `c-73-1-2-3`, `ec2-73-1-2-3`, `pool-73-1-2-3`,
// `hsd1`, ...
const IP_DERIVED_LABEL_RE = [
  /^\d+(-\d+)+$/,
  /^[a-z0-9]+-\d+(-\d+)+$/,
  /^hsd\d*$/,
  /^customer\d*$/,
];

// Standalone labels that scream "residential / consumer ISP" when they appear
// in a PTR. `host` / `mail` / `web` are intentionally absent — those are
// perfectly normal corporate subdomain labels.
const ISP_MARKER_LABEL_RE = /^(adsl|dsl|pool|static|dynamic|cable|ppp|dial|subnet|broadband|residential|dialup)$/;

function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^[0-9a-f:]+$/i.test(host);
}

/**
 * A client IP is only worth enriching when it plausibly denotes a real address:
 * a dotted-quad IPv4 whose octets are all <= 255, or an IPv6 literal (contains
 * a colon). Anything else is attacker-controlled junk from a spoofed
 * `x-forwarded-for` — enriching it would burn an outbound call and could let a
 * caller poison visitor_logs.company.
 */
export function isPlausibleClientIp(ip: unknown): ip is string {
  if (typeof ip !== "string" || ip.length === 0 || ip.length > 45) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return ip.split(".").every((octet) => Number(octet) <= 255);
  }
  return ip.includes(":");
}

function isValidHostname(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  const labelRe = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
  return labels.every((l) => labelRe.test(l) && l.length <= 63);
}

function isIspLike(host: string): boolean {
  const labels = host.split(".");
  for (const label of labels) {
    if (IP_DERIVED_LABEL_RE.some((re) => re.test(label))) return true;
    if (ISP_MARKER_LABEL_RE.test(label)) return true;
    if (/^\d+$/.test(label)) return true;
  }
  return false;
}

/**
 * Extract the registrable-domain-ish name from a corporate PTR hostname, or
 * null when the hostname cannot be confidently attributed to an organization.
 * The registered domain is the last 2 labels (last 3 under a two-part ccTLD
 * like `.co.uk`). It is returned verbatim — the "company" we report is the
 * registrable domain, never an invented human-readable brand.
 */
export function cleanPtrToCompany(ptrHostname: string): string | null {
  let host = String(ptrHostname || "").trim().toLowerCase().replace(/\.+$/, "");
  if (!host || isIpLiteral(host) || !isValidHostname(host)) return null;
  if (isIspLike(host)) return null;

  const labels = host.split(".");
  let registered: string;
  const last = labels[labels.length - 1];
  const secondLast = labels[labels.length - 2];
  if (labels.length >= 3 && last.length === 2 && SECOND_LEVEL_CCTLD.has(secondLast)) {
    registered = labels.slice(-3).join(".");
  } else {
    registered = labels.slice(-2).join(".");
  }

  const tld = registered.split(".").pop() ?? "";
  if (NON_CORPORATE_TLDS.has(tld)) return null;
  if (ISP_REGISTERED_DOMAINS.has(registered)) return null;
  return registered;
}

async function ptrLookup(ip: string): Promise<string | null> {
  const url = `https://dns.google/resolve?name=${encodeURIComponent(ip)}&type=PTR`;
  const res = await fetch(url, { signal: AbortSignal.timeout(PTR_TIMEOUT_MS) });
  if (!res.ok) return null;
  const json: { Answer?: Array<{ data?: string }> } = await res.json();
  const answer = json.Answer?.[0];
  if (!answer || typeof answer.data !== "string" || answer.data.trim() === "") return null;
  return answer.data.trim();
}

export async function enrichCompany(cfg: EnrichmentConfig, ip: string): Promise<EnrichmentResult> {
  // Never enrich a spoofed / non-routable value: routes pass the "0.0.0.0"
  // sentinel for invalid client IPs, and the unspecified address is rejected
  // here too. Rejecting before any branch guarantees zero outbound calls for
  // junk input (an attacker cannot burn PTR/provider lookups).
  if (!isPlausibleClientIp(ip) || ip === "0.0.0.0") return { source: "none" };

  const mode = String(cfg.ENRICHMENT_MODE || "none").trim().toLowerCase();

  if (mode === "provider") {
    const url = cfg.ENRICHMENT_PROVIDER_URL;
    const token = cfg.ENRICHMENT_PROVIDER_TOKEN;
    if (!url || !token) return { source: "none" };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ip }),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      if (!res.ok) return { source: "none" };
      const json: { company?: unknown; domain?: unknown } = await res.json();
      const company = typeof json.company === "string" && json.company.trim() ? json.company.trim() : undefined;
      const domain = typeof json.domain === "string" && json.domain.trim() ? json.domain.trim() : undefined;
      if (!company && !domain) return { source: "none" };
      return {
        source: "provider",
        ...(company ? { company } : {}),
        ...(domain ? { domain } : {}),
      };
    } catch {
      return { source: "none" };
    }
  }

  if (mode === "rdns") {
    try {
      const ptr = await ptrLookup(ip);
      if (!ptr) return { source: "none" };
      const company = cleanPtrToCompany(ptr);
      if (!company) return { source: "none" };
      return { company, domain: company, source: "rdns" };
    } catch {
      return { source: "none" };
    }
  }

  return { source: "none" };
}
