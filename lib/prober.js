const https = require('https');
const http = require('http');
const tls = require('tls');
const { matchSignatures } = require('./signatures');
const { getCachedDomain, cacheDomain } = require('./db');

function isSafeDomain(domain) {
  if (!domain) return false;
  // Block raw IP addresses
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(domain)) return false;
  if (/^[a-fA-F0-9:]+$/.test(domain)) return false;
  
  // Block localhost, private subnets, cloud metadata
  const forbidden = [
    'localhost', '127.0.0.1', '0.0.0.0', '169.254.169.254',
    'instance-data', 'metadata.google.internal'
  ];
  if (forbidden.some(f => domain.includes(f))) return false;

  // Block private TLDs & invalid characters
  if (/\.(local|internal|lan|test|invalid|localhost)$/i.test(domain)) return false;
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return false;

  return true;
}

function normalizeDomain(input) {
  if (!input) return null;
  let domain = input.trim().toLowerCase();
  domain = domain.replace(/^https?:\/\//, '');
  domain = domain.replace(/\/.*$/, '');
  domain = domain.replace(/:\d+$/, ''); // strip explicit port
  domain = domain.replace(/^www\./, '');
  if (!isSafeDomain(domain)) return null;
  return domain;
}

// Perform HTTP request with timeout
function fetchWebsiteDetails(domain) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const url = `https://${domain}`;

    const req = https.get(url, { timeout: 4500, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) StackRadarBot/1.0 (+https://stackradar.io)' } }, (res) => {
      let data = '';
      const responseTime = Date.now() - startTime;

      res.on('data', (chunk) => {
        if (data.length < 150000) {
          data += chunk.toString('utf8');
        }
      });

      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          responseTimeMs: responseTime,
          html: data,
          cert: (res.socket && typeof res.socket.getPeerCertificate === 'function') ? res.socket.getPeerCertificate() : null
        });
      });
    });

    req.on('error', (err) => {
      // Fallback to HTTP if HTTPS fails
      const httpUrl = `http://${domain}`;
      const httpReq = http.get(httpUrl, { timeout: 3500 }, (httpRes) => {
        let httpData = '';
        const httpResponseTime = Date.now() - startTime;
        httpRes.on('data', (chunk) => {
          if (httpData.length < 150000) httpData += chunk.toString('utf8');
        });
        httpRes.on('end', () => {
          resolve({
            statusCode: httpRes.statusCode,
            headers: httpRes.headers,
            responseTimeMs: httpResponseTime,
            html: httpData,
            cert: null
          });
        });
      });
      httpReq.on('error', () => {
        resolve({
          statusCode: 503,
          headers: {},
          responseTimeMs: Date.now() - startTime,
          html: '',
          cert: null,
          error: err.message
        });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({
        statusCode: 504,
        headers: {},
        responseTimeMs: 4500,
        html: '',
        cert: null,
        error: 'Connection Timeout'
      });
    });
  });
}

function evaluateSecurity(headers, cert) {
  let score = 50; // baseline
  const audit = [];

  const hsts = headers['strict-transport-security'];
  if (hsts) {
    score += 15;
    audit.push({ name: 'HSTS Header', status: 'pass', detail: 'Strict Transport Security is enabled' });
  } else {
    audit.push({ name: 'HSTS Header', status: 'fail', detail: 'Missing Strict-Transport-Security header' });
  }

  const csp = headers['content-security-policy'];
  if (csp) {
    score += 15;
    audit.push({ name: 'Content Security Policy (CSP)', status: 'pass', detail: 'CSP policy configured' });
  } else {
    audit.push({ name: 'Content Security Policy (CSP)', status: 'warning', detail: 'No CSP header found' });
  }

  const xframe = headers['x-frame-options'];
  if (xframe) {
    score += 10;
    audit.push({ name: 'X-Frame-Options', status: 'pass', detail: `Clickjacking protection active (${xframe})` });
  } else {
    audit.push({ name: 'X-Frame-Options', status: 'fail', detail: 'Vulnerable to clickjacking attacks' });
  }

  const xcontent = headers['x-content-type-options'];
  if (xcontent) {
    score += 10;
    audit.push({ name: 'X-Content-Type-Options', status: 'pass', detail: 'MIME sniffing prevention active' });
  } else {
    audit.push({ name: 'X-Content-Type-Options', status: 'warning', detail: 'Missing nosniff directive' });
  }

  const sslValid = cert && cert.valid_to && new Date(cert.valid_to) > new Date();
  if (sslValid) {
    audit.push({ name: 'SSL Certificate', status: 'pass', detail: `Valid certificate issued by ${cert.issuer ? cert.issuer.O || cert.issuer.CN : 'Authority'}` });
  } else {
    audit.push({ name: 'SSL Certificate', status: 'warning', detail: 'No direct HTTPS TLS certificate info available' });
  }

  return {
    score: Math.min(100, score),
    grade: score >= 85 ? 'A+' : score >= 70 ? 'A' : score >= 55 ? 'B' : 'C',
    checks: audit,
    assessment_type: 'header_inspection',
    label: 'HTTP header inspection (not a penetration test)'
  };
}

function computeBudgetModel(detectedTech) {
  const totalCost = detectedTech.reduce((sum, t) => sum + (t.estimated_cost || 0), 0);
  // Catalog fingerprint sum, NOT verified spend. Label it explicitly so it can
  // never be mistaken for a verified lead-rank band (the old "Growth ($800-3k)"
  // misbucketed every domain into the same mid tier).
  const tier = 'Fingerprint estimate — not verified spend';
  // Evidence-weighted confidence: grade by detection quality AND component-type
  // coverage, not raw signature count. A pile of framework hits with no real
  // component depth (DBs, auth, payments, infra) must not read as "high". A raw
  // count floor is preserved so a genuinely deep stack still registers, but a
  // shallow single-category result can never be "high".
  const weight = { high: 3, medium: 2, low: 1 };
  const evidence = detectedTech.reduce((sum, t) => sum + (weight[(t.confidence) || 'low'] || 1), 0);
  const coverage = new Set(detectedTech.map((t) => (t.category || 'unknown')).filter(Boolean)).size;
  const confidence = detectedTech.length >= 15 || (evidence >= 12 && coverage >= 4)
    ? 'high'
    : detectedTech.length >= 6 || (evidence >= 5 && coverage >= 2)
      ? 'medium'
      : 'low';
  return {
    estimated_total_usd: totalCost,
    tier,
    confidence,
    method: 'catalog_estimate',
    disclaimer: 'Catalog fingerprint estimate summed from public signature matches. NOT a verified spend figure — do not use for lead ranking or budgeting.'
  };
}

// A cached result is stale when it still carries a pre-honesty budget tier that
// reads as a verified lead-rank band. Discard it so the honest-labeling fix
// surfaces on previously-scanned domains instead of being masked by the cache.
function isStaleCachedResult(cached) {
  const tier = (cached && cached.budget_tier) || '';
  if (!tier) return false;
  return /Growth|Enterprise|Bootstrap/.test(tier);
}

async function analyzeDomain(inputDomain, forceRefresh = false) {
  const domain = normalizeDomain(inputDomain);
  if (!domain) {
    throw new Error('Invalid domain input provided');
  }

  // Check cache first
  if (!forceRefresh) {
    const cached = getCachedDomain(domain);
    if (cached && !isStaleCachedResult(cached)) {
      const scanned = new Date(cached.updated_at).getTime();
      const age = Math.max(0, Date.now() - scanned);
      return {
        ...cached, cached: true,
        data_age_ms: age,
        scanned_at: new Date(scanned).toISOString(),
        next_refresh_at: new Date(scanned + 86400_000).toISOString(),
      };
    }
  }

  const res = await fetchWebsiteDetails(domain);
  const detectedTech = matchSignatures(res.headers, res.html, domain);
  const security = evaluateSecurity(res.headers, res.cert);

  // Calculate Estimated Monthly Tech Budget
  const budget_model = computeBudgetModel(detectedTech);
  const totalCost = budget_model.estimated_total_usd;

  const result = createAnalysisResult({
    domain,
    status: res.statusCode === 200 ? 'online' : res.statusCode < 500 ? 'active' : 'unreachable',
    http_status: res.statusCode,
    response_time_ms: res.responseTimeMs,
    tech_stack: detectedTech,
    tech_count: detectedTech.length,
    estimated_monthly_spend: `~$${totalCost.toLocaleString()} / mo (unverified fingerprint estimate)`,
    budget_tier: budget_model.tier,
    total_cost_usd: totalCost,
    budget_model,
    security_audit: security,
    server_header: res.headers['server'] || 'Protected / Hidden',
    analyzed_at: new Date().toISOString(),
    cached: false,
    data_age_ms: 0,
    scanned_at: new Date().toISOString(),
    next_refresh_at: new Date(Date.now() + 86400_000).toISOString()
  });

  // Save to DB cache for 24 hours
  cacheDomain(domain, result, 86400);

  return result;
}

// Single construction point for the AnalysisResult shape. ANALYSIS_FIELDS is
// derived from the object this returns, so the field contract cannot silently
// diverge from what analyzeDomain actually emits.
function createAnalysisResult({
  domain, status, http_status, response_time_ms, tech_stack, tech_count,
  estimated_monthly_spend, budget_tier, total_cost_usd, budget_model,
  security_audit, server_header, analyzed_at, cached, data_age_ms,
  scanned_at, next_refresh_at
}) {
  return {
    domain,
    status,
    http_status,
    response_time_ms,
    tech_stack,
    tech_count,
    estimated_monthly_spend,
    budget_tier,
    total_cost_usd,
    budget_model,
    security_audit,
    server_header,
    analyzed_at,
    cached,
    data_age_ms,
    scanned_at,
    next_refresh_at
  };
}

// Source of truth for the cross-runtime AnalysisResult field contract. The
// Worker's prober exports the same list; test/contract.test.js asserts the two
// are equal. Note: contact_emails was removed from the product in v6.1.0 and is
// intentionally NOT emitted here (see docs/ARCHITECTURE.md).
const ANALYSIS_FIELDS = Object.keys(createAnalysisResult({
  domain: '', status: '', http_status: 200, response_time_ms: 0, tech_stack: [],
  tech_count: 0, estimated_monthly_spend: '', budget_tier: '', total_cost_usd: 0,
  budget_model: { estimated_total_usd: 0, tier: '', confidence: 'low', method: 'catalog_estimate', disclaimer: '' },
  security_audit: { score: 0, grade: '', checks: [], assessment_type: 'header_inspection', label: '' },
  server_header: '', analyzed_at: '', cached: false, data_age_ms: 0,
  scanned_at: '', next_refresh_at: ''
}));

module.exports = {
  isSafeDomain,
  normalizeDomain,
  analyzeDomain,
  evaluateSecurity,
  computeBudgetModel,
  ANALYSIS_FIELDS
};
