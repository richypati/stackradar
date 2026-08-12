import { matchSignatures, type TechSignatureMatch } from "./signatures";
import { getCachedDomain, cacheDomain, type Env } from "./db";

interface PeerCertificate {
  valid_to?: string;
  issuer?: { O?: string; CN?: string };
}

interface WebsiteDetails {
  statusCode: number;
  headers: Record<string, string>;
  responseTimeMs: number;
  html: string;
  cert: PeerCertificate | null;
  error?: string;
}

interface SecurityCheck {
  name: string;
  status: "pass" | "fail" | "warning";
  detail: string;
}

interface SecurityAudit {
  score: number;
  grade: string;
  checks: SecurityCheck[];
  assessment_type: "header_inspection";
  label: string;
}

export interface BudgetModel {
  estimated_total_usd: number;
  tier: string;
  confidence: "low" | "medium" | "high";
  method: "catalog_estimate";
  disclaimer: string;
}

export interface AnalysisResult {
  domain: string;
  status: string;
  http_status: number;
  response_time_ms: number;
  tech_stack: TechSignatureMatch[];
  tech_count: number;
  estimated_monthly_spend: string;
  budget_tier: string;
  total_cost_usd: number;
  budget_model: BudgetModel;
  security_audit: SecurityAudit;
  server_header: string;
  analyzed_at: string;
  cached: boolean;
  data_age_ms: number;
  scanned_at: string;
  next_refresh_at: string;
}

export function isSafeDomain(domain: string): boolean {
  if (!domain) return false;
  // Block raw IP addresses
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(domain)) return false;
  if (/^[a-fA-F0-9:]+$/.test(domain)) return false;

  // Block localhost, private subnets, cloud metadata
  const forbidden = [
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
    "169.254.169.254",
    "instance-data",
    "metadata.google.internal",
  ];
  if (forbidden.some((f) => domain.includes(f))) return false;

  // Block private TLDs & invalid characters
  if (/\.(local|internal|lan|test|invalid|localhost)$/i.test(domain)) return false;
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return false;

  return true;
}

export function normalizeDomain(input: string): string | null {
  if (!input) return null;
  let domain = input.trim().toLowerCase();
  domain = domain.replace(/^https?:\/\//, "");
  domain = domain.replace(/\/.*$/, "");
  domain = domain.replace(/:\d+$/, "");
  domain = domain.replace(/^www\./, "");
  if (!isSafeDomain(domain)) return null;
  return domain;
}

async function fetchWebsiteDetails(domain: string): Promise<WebsiteDetails> {
  const startTime = Date.now();
  try {
    const res = await fetch(`https://${domain}`, {
      signal: AbortSignal.timeout(4500),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) StackRadarBot/1.0 (+https://stackradar.io)",
      },
    });
    const html = (await res.text()).slice(0, 150000);
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return {
      statusCode: res.status,
      headers,
      responseTimeMs: Date.now() - startTime,
      html,
      cert: null,
    };
  } catch (err) {
    if (err && (err as DOMException).name === "TimeoutError") {
      return {
        statusCode: 504,
        headers: {},
        responseTimeMs: 4500,
        html: "",
        cert: null,
        error: "Connection Timeout",
      };
    }
    try {
      const res = await fetch(`http://${domain}`, { signal: AbortSignal.timeout(3500) });
      const html = (await res.text()).slice(0, 150000);
      const headers: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return { statusCode: res.status, headers, responseTimeMs: Date.now() - startTime, html, cert: null };
    } catch {
      return { statusCode: 503, headers: {}, responseTimeMs: Date.now() - startTime, html: "", cert: null };
    }
  }
}

export function evaluateSecurity(headers: Record<string, string>, cert: PeerCertificate | null): SecurityAudit {
  let score = 50; // baseline
  const audit: SecurityCheck[] = [];

  const hsts = headers["strict-transport-security"];
  if (hsts) {
    score += 15;
    audit.push({ name: "HSTS Header", status: "pass", detail: "Strict Transport Security is enabled" });
  } else {
    audit.push({ name: "HSTS Header", status: "fail", detail: "Missing Strict-Transport-Security header" });
  }

  const csp = headers["content-security-policy"];
  if (csp) {
    score += 15;
    audit.push({ name: "Content Security Policy (CSP)", status: "pass", detail: "CSP policy configured" });
  } else {
    audit.push({ name: "Content Security Policy (CSP)", status: "warning", detail: "No CSP header found" });
  }

  const xframe = headers["x-frame-options"];
  if (xframe) {
    score += 10;
    audit.push({ name: "X-Frame-Options", status: "pass", detail: `Clickjacking protection active (${xframe})` });
  } else {
    audit.push({ name: "X-Frame-Options", status: "fail", detail: "Vulnerable to clickjacking attacks" });
  }

  const xcontent = headers["x-content-type-options"];
  if (xcontent) {
    score += 10;
    audit.push({ name: "X-Content-Type-Options", status: "pass", detail: "MIME sniffing prevention active" });
  } else {
    audit.push({ name: "X-Content-Type-Options", status: "warning", detail: "Missing nosniff directive" });
  }

  const sslValid = cert && cert.valid_to && new Date(cert.valid_to) > new Date();
  if (sslValid) {
    audit.push({
      name: "SSL Certificate",
      status: "pass",
      detail: `Valid certificate issued by ${cert!.issuer ? cert!.issuer.O || cert!.issuer.CN : "Authority"}`,
    });
  } else {
    audit.push({ name: "SSL Certificate", status: "warning", detail: "No direct HTTPS TLS certificate info available" });
  }

  return {
    score: Math.min(100, score),
    grade: score >= 85 ? "A+" : score >= 70 ? "A" : score >= 55 ? "B" : "C",
    checks: audit,
    assessment_type: "header_inspection",
    label: "HTTP header inspection (not a penetration test)",
  };
}

export function computeBudgetModel(detectedTech: { name: string; estimated_cost?: number }[]): BudgetModel {
  const totalCost = detectedTech.reduce((sum, t) => sum + (t.estimated_cost || 0), 0);
  const tier = totalCost >= 3000 ? "Enterprise ($3,000+/mo)"
    : totalCost >= 800 ? "Growth ($800–$3,000/mo)" : "Bootstrap (<$800/mo)";
  const confidence = detectedTech.length >= 10 ? "high" : detectedTech.length >= 3 ? "medium" : "low";
  return {
    estimated_total_usd: totalCost,
    tier,
    confidence,
    method: "catalog_estimate",
    disclaimer: "estimated from a public signature catalog; not a verified spend figure.",
  };
}

export async function analyzeDomain(env: Env, inputDomain: string, forceRefresh = false): Promise<AnalysisResult> {
  const domain = normalizeDomain(inputDomain);
  if (!domain) {
    throw new Error("Invalid domain input provided");
  }

  // Check cache first
  if (!forceRefresh) {
    const cached = await getCachedDomain(env, domain);
    if (cached) {
      const scanned = new Date(cached.updated_at as string).getTime();
      const age = Math.max(0, Date.now() - scanned);
      return {
        ...(cached as unknown as AnalysisResult), cached: true,
        data_age_ms: age,
        scanned_at: new Date(scanned).toISOString(),
        next_refresh_at: new Date(scanned + 86400_000).toISOString(),
      };
    }
  }

  const res = await fetchWebsiteDetails(domain);
  const detectedTech = matchSignatures(res.headers, res.html);
  const security = evaluateSecurity(res.headers, res.cert);

  // Calculate Estimated Monthly Tech Budget
  const budget_model = computeBudgetModel(detectedTech);
  const totalCost = budget_model.estimated_total_usd;

  const result: AnalysisResult = {
    domain,
    status: res.statusCode === 200 ? "online" : res.statusCode < 500 ? "active" : "unreachable",
    http_status: res.statusCode,
    response_time_ms: res.responseTimeMs,
    tech_stack: detectedTech,
    tech_count: detectedTech.length,
    estimated_monthly_spend: `$${totalCost.toLocaleString()} / mo`,
    budget_tier: budget_model.tier,
    total_cost_usd: totalCost,
    budget_model,
    security_audit: security,
    server_header: res.headers["server"] || "Protected / Hidden",
    analyzed_at: new Date().toISOString(),
    cached: false,
    data_age_ms: 0,
    scanned_at: new Date().toISOString(),
    next_refresh_at: new Date(Date.now() + 86400_000).toISOString(),
  };

  // Save to DB cache for 24 hours
  await cacheDomain(env, domain, result, 86400);

  return result;
}
