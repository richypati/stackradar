import seedDomains from "../../../shared/seed-domains.json";

export interface SecurityCheck {
  name: string;
  status: string;
  detail: string;
}

export interface SecurityAudit {
  grade: string;
  score: number;
  checks: SecurityCheck[];
  assessment_type?: "header_inspection";
  label?: string;
}

export interface TechStackItem {
  name: string;
  category: string;
  confidence?: string;
  estimated_cost?: number;
}

export interface ReportBudgetModel {
  estimated_total_usd?: number;
  tier?: string;
  confidence?: "low" | "medium" | "high";
  method?: string;
  disclaimer?: string;
}

export interface ReportAnalysis {
  domain: string;
  server_header: string;
  tech_stack: TechStackItem[];
  security_audit: SecurityAudit;
  response_time_ms: number;
  status: string;
  http_status?: number;
  analyzed_at: string;
  tech_count: number;
  estimated_monthly_spend: string;
  budget_tier: string;
  budget_model?: ReportBudgetModel;
}

export interface ExportAnalysisRow {
  domain: string;
  status: string;
  http_status: number;
  response_time_ms: number;
  tech_count: number;
  total_cost_usd: number;
  security_grade: string;
  server_header: string;
  scanned_at: string;
}

export const EXPORT_CSV_COLUMNS: Array<keyof ExportAnalysisRow> = [
  "domain",
  "status",
  "http_status",
  "response_time_ms",
  "tech_count",
  "total_cost_usd",
  "security_grade",
  "server_header",
  "scanned_at",
];

function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  // Formula-injection guard: prefix values that start with `=`, `+`, `-`, or
  // `@` with a single quote so spreadsheet apps treat them as text, then RFC
  // 4180-quote as normal (quote any field containing a comma, quote, or
  // newline, and double-up embedded quotes).
  const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function toCsv(results: ExportAnalysisRow[]): string {
  const header = EXPORT_CSV_COLUMNS.join(",");
  const lines = results.map((r) => EXPORT_CSV_COLUMNS.map((c) => csvField(r[c])).join(","));
  return [header, ...lines].join("\r\n");
}

// Canonical popular-domain list (single source shared with the Express
// batch_scan_top1000.js pre-index and the Worker maintenance rotation).
export const POPULAR_DOMAINS: readonly string[] = seedDomains.POPULAR_DOMAINS;

export function escapeHTML(str: string): string {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function generateReportHTML(analysis: ReportAnalysis, baseUrl: string = 'http://localhost:3000'): string {
  const domain = escapeHTML(analysis.domain);
  const serverHeader = escapeHTML(analysis.server_header || 'Hidden');
  const status = escapeHTML(analysis.status || 'online');
  const grade = escapeHTML(analysis.security_audit.grade || 'A+');
  const gradeClass = grade.toLowerCase().replace('+', '-plus');
  const spend = escapeHTML(analysis.estimated_monthly_spend || '$0 / mo');
  const tier = escapeHTML(analysis.budget_tier || 'Bootstrap');

  // budget_model is additive (v6.3.0); fall back for cached/legacy payloads.
  const budget: Partial<ReportBudgetModel> = analysis.budget_model || {};
  const confidence = budget.confidence || 'low';
  const confidenceClass = confidence === 'high' ? 'conf-high' : confidence === 'medium' ? 'conf-medium' : 'conf-low';
  const disclaimer = escapeHTML(
    budget.disclaimer || 'Estimated from a public signature catalog; not a verified spend figure.',
  );
  const method = escapeHTML(budget.method || 'catalog_estimate');

  const techStackDescription = analysis.tech_stack.length > 0
    ? analysis.tech_stack.map(t => escapeHTML(t.name)).join(', ')
    : 'No public client-side framework detected or headers hidden for privacy.';

  const techBadges = analysis.tech_stack.length > 0
    ? analysis.tech_stack.map(t => {
        const cost = t.estimated_cost || 0;
        const costChip = cost > 0 ? `<span class="cost-chip">$${cost}/mo</span>` : '';
        const conf = t.confidence === 'high' ? 'conf-high' : t.confidence === 'medium' ? 'conf-medium' : 'conf-low';
        return `<span class="tech-tag"><span class="conf-dot ${conf}" title="confidence: ${escapeHTML(t.confidence || 'medium')}"></span>${escapeHTML(t.name)} <small>${escapeHTML(t.category || '')}</small>${costChip}</span>`;
      }).join('')
    : '<div class="no-tech">No public client-side framework detected or headers hidden for privacy.</div>';

  const securityChecks = analysis.security_audit.checks.map(c => {
    const icon = c.status === 'pass' ? '✓' : c.status === 'warning' ? '⚠' : '✕';
    return `
    <div class="check-item ${escapeHTML(c.status)}">
      <span class="status-indicator">${icon}</span>
      <div>
        <strong>${escapeHTML(c.name)}</strong>
        <p>${escapeHTML(c.detail)}</p>
      </div>
    </div>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <title>${domain} Tech Stack, HTTP Header Check & API Report - StackRadar</title>
  <meta name="description" content="View real-time technology stack analysis, HTTP security header inspection, response latency, and infrastructure headers for ${domain}. Access via StackRadar REST API.">
  <meta property="og:title" content="${domain} Technology Stack & HTTP Header Check | StackRadar">
  <meta property="og:description" content="Detected ${analysis.tech_count} technologies on ${domain}. HTTP Header Check: ${analysis.security_audit.grade} (${analysis.security_audit.score}/100).">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${baseUrl}/report/${domain}">
  <meta property="og:image" content="${baseUrl}/api/v1/badge/${domain}.svg">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/style.css">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    "headline": "${domain} Technology Stack Audit",
    "description": "Tech stack detection and HTTP security header inspection for ${domain}",
    "datePublished": "${analysis.analyzed_at}",
    "dateModified": "${analysis.analyzed_at}",
    "author": { "@type": "Organization", "name": "StackRadar" },
    "publisher": {
      "@type": "Organization",
      "name": "StackRadar",
      "logo": { "@type": "ImageObject", "url": "${baseUrl}/favicon.svg" }
    },
    "mainEntityOfPage": { "@type": "WebPage", "@id": "${baseUrl}/report/${domain}" },
    "about": { "@type": "Thing", "name": "${domain} technology stack", "description": "${techStackDescription}" }
  }
  </script>
</head>
<body class="report-body">
  <header class="navbar">
    <div class="container flex-between">
      <a href="/" class="logo">
        <span class="logo-icon">📡</span>
        <span class="logo-text">Stack<strong>Radar</strong></span>
      </a>
      <div class="nav-links">
        <a href="/">Home</a>
        <a href="/dashboard.html">Developer Dashboard</a>
        <a href="/#pricing" class="btn btn-primary btn-sm">Get API Key</a>
      </div>
    </div>
  </header>

  <main class="report-container">
    <!-- Hero -->
    <section class="card report-hero">
      <div class="report-hero-main">
        <span class="status-badge ${status}">${status.toUpperCase()}</span>
        <h1 class="report-domain">${domain}</h1>
        <p class="report-sub">Analyzed ${new Date(analysis.analyzed_at).toLocaleDateString()} · Latency <strong>${analysis.response_time_ms}ms</strong> · Server <code>${serverHeader}</code></p>
      </div>
      <div class="report-hero-side">
        <div class="grade-box grade-${gradeClass}">
          <div class="grade-letter">${grade}</div>
          <div class="grade-label">Header Check</div>
          <div class="grade-score">(${analysis.security_audit.score}/100)</div>
        </div>
        <a class="badge-link" href="${baseUrl}/api/v1/badge/${domain}.svg" title="SVG trust badge for this domain">SVG badge ↗</a>
      </div>
    </section>

    <!-- Key stats band -->
    <section class="report-stats">
      <div class="stat-card">
        <div class="stat-icon">⚡</div>
        <div class="stat-value">${analysis.response_time_ms}<span class="stat-unit">ms</span></div>
        <div class="stat-label">Response time</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">🌐</div>
        <div class="stat-value">${analysis.http_status}</div>
        <div class="stat-label">HTTP status</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">🧩</div>
        <div class="stat-value">${analysis.tech_count}</div>
        <div class="stat-label">Technologies</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">💰</div>
        <div class="stat-value stat-money">${spend}</div>
        <div class="stat-label">Est. budget / mo</div>
      </div>
    </section>

    <div class="grid grid-2 gap-lg">
      <!-- Detected tech -->
      <section class="card">
        <div class="card-head">
          <h2>Detected Technologies</h2>
          <span class="count-pill">${analysis.tech_count}</span>
        </div>
        <div class="tech-grid">
          ${techBadges}
        </div>
      </section>

      <!-- Budget model (transparent) -->
      <section class="card">
        <div class="card-head">
          <h2>Estimated Monthly Spend</h2>
          <span class="confidence-pill ${confidenceClass}">${confidence} confidence</span>
        </div>
        <div class="budget-total">${spend}</div>
        <div class="budget-tier">${tier}</div>
        <p class="budget-note">${disclaimer}</p>
        <p class="budget-method">Method: ${method} · ${analysis.tech_count} detection signal${analysis.tech_count === 1 ? '' : 's'}</p>
      </section>
    </div>

    <!-- Security inspection -->
    <section class="card">
      <div class="card-head">
        <h2>HTTP Header Inspection</h2>
        <span class="grade-chip grade-${gradeClass}">Grade ${grade}</span>
      </div>
      <p class="subtext">${escapeHTML(analysis.security_audit.label || 'HTTP header inspection (not a penetration test)')}</p>
      <div class="checks-list">
        ${securityChecks}
      </div>
    </section>

    <!-- API callout -->
    <section class="card api-callout-card">
      <div class="flex-between align-center callout-row">
        <div>
          <h3>Query ${domain} Programmatically</h3>
          <p>Retrieve this real-time JSON payload instantly via our low-latency B2B REST API.</p>
        </div>
        <a href="/dashboard.html" class="btn btn-secondary">Get API Credentials</a>
      </div>
      <div class="code-wrap">
        <button type="button" class="copy-btn" onclick="copyReportCode(this)" title="Copy curl command">Copy</button>
        <pre class="code-block"><code>curl -X POST "${baseUrl}/api/v1/analyze" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"domain": "${domain}"}'</code></pre>
      </div>
    </section>

    <!-- Compare -->
    <section class="card popular-links">
      <h3>Compare Other Popular Domains</h3>
      <div class="domain-chips">
        ${POPULAR_DOMAINS.map(d => `<a href="/report/${d}" class="chip">${d}</a>`).join('')}
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container text-center">
      <p>© ${new Date().getFullYear()} StackRadar Inc. Autonomous B2B Micro-Intelligence Engine.</p>
    </div>
  </footer>

  <script>
    function copyReportCode(btn) {
      const code = btn.parentElement.querySelector('code');
      if (!code) return;
      const text = code.textContent.trim() + '\\n';
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => {
        btn.textContent = 'Copied ✓';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
      }).catch(() => {
        btn.textContent = 'Select & copy manually';
        setTimeout(() => { btn.textContent = 'Copy'; }, 2500);
      });
    }
  </script>
</body>
</html>`;
}

export function generateSitemapXML(baseUrl: string = 'http://localhost:3000', customDomains: string[] = []): string {
  const allDomains = Array.from(new Set([...POPULAR_DOMAINS, ...customDomains]));
  const urls = allDomains.map(d => `
  <url>
    <loc>${baseUrl}/report/${d}</loc>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>`).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <changefreq>always</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${baseUrl}/dashboard.html</loc>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>${urls}
</urlset>`;
}

export function generateRobotsTXT(baseUrl: string = 'http://localhost:3000'): string {
  return `User-agent: *
Allow: /
Allow: /report/
Allow: /dashboard.html

Sitemap: ${baseUrl}/sitemap.xml`;
}

export function generateRSSXML(baseUrl: string = 'http://localhost:3000'): string {
  const items = POPULAR_DOMAINS.map(d => `
  <item>
    <title>Tech Stack &amp; HTTP Header Check: ${d}</title>
    <link>${baseUrl}/report/${d}</link>
    <description>Real-time technology framework fingerprint and HTTP security header check report for ${d}</description>
    <pubDate>${new Date().toUTCString()}</pubDate>
    <guid>${baseUrl}/report/${d}</guid>
  </item>`).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>StackRadar Developer Tech Intelligence Feed</title>
    <link>${baseUrl}</link>
    <description>Live updates on tech stack detections, security scores, and API benchmarks.</description>
    <language>en-us</language>
    ${items}
  </channel>
</rss>`;
}

export function generateBadgeSVG(domain: string, grade: string = 'A+', score: number = 100, latency: number = 50): string {
  const color = (grade === 'A+' || grade === 'A') ? '#10b981' : (grade === 'B' ? '#f59e0b' : '#ef4444');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="28" viewBox="0 0 220 28" fill="none">
  <rect width="220" height="28" rx="6" fill="#0f172a" stroke="#1e293b"/>
  <text x="10" y="18" fill="#94a3b8" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600">StackRadar</text>
  <rect x="80" y="4" width="70" height="20" rx="4" fill="${color}" fill-opacity="0.15" stroke="${color}" stroke-opacity="0.4"/>
  <text x="115" y="18" fill="${color}" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="800" text-anchor="middle">Grade ${grade}</text>
  <text x="160" y="18" fill="#64748b" font-family="Fira Code, monospace" font-size="10">${latency}ms</text>
</svg>`;
}
