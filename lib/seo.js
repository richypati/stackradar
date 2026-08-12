const EXPORT_CSV_COLUMNS = [
  'domain', 'status', 'http_status', 'response_time_ms', 'tech_count',
  'total_cost_usd', 'security_grade', 'server_header', 'scanned_at'
];

function csvField(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  // Formula-injection guard: prefix values that start with `=`, `+`, `-`, or
  // `@` with a single quote so spreadsheet apps treat them as text, then RFC
  // 4180-quote as normal (quote any field containing a comma, quote, or
  // newline, and double-up embedded quotes).
  const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

function toCsv(results) {
  const header = EXPORT_CSV_COLUMNS.join(',');
  const lines = results.map(r => EXPORT_CSV_COLUMNS.map(c => csvField(r[c])).join(','));
  return [header, ...lines].join('\r\n');
}

const POPULAR_DOMAINS = [
  'github.com', 'stripe.com', 'vercel.com', 'shopify.com', 'netflix.com',
  'airbnb.com', 'spotify.com', 'slack.com', 'notion.so', 'figma.com',
  'linear.app', 'openai.com', 'supabase.com', 'resend.com', 'posthog.com'
];

function escapeHTML(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function generateReportHTML(analysis, baseUrl = 'http://localhost:3000') {
  const domain = escapeHTML(analysis.domain);
  const serverHeader = escapeHTML(analysis.server_header || 'Hidden');
  
  const techBadges = analysis.tech_stack.length > 0
    ? analysis.tech_stack.map(t => `<span class="tech-tag"><span class="tech-icon">⚡</span> ${escapeHTML(t.name)} <small>(${escapeHTML(t.category)})</small></span>`).join('')
    : '<div class="no-tech">No public client-side framework detected or headers hidden for privacy.</div>';

  const securityChecks = analysis.security_audit.checks.map(c => `
    <div class="check-item ${escapeHTML(c.status)}">
      <span class="status-indicator"></span>
      <div>
        <strong>${escapeHTML(c.name)}</strong>
        <p>${escapeHTML(c.detail)}</p>
      </div>
    </div>
  `).join('');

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
  <link rel="stylesheet" href="/style.css">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    "headline": "${domain} Technology Stack Audit",
    "description": "Tech stack detection and HTTP security header inspection for ${domain}",
    "author": { "@type": "Organization", "name": "StackRadar" }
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

  <main class="container report-container">
    <div class="report-header">
      <div class="domain-meta">
        <span class="status-badge ${analysis.status}">${analysis.status.toUpperCase()}</span>
        <h1>${domain}</h1>
        <p class="subtext">Analyzed ${new Date(analysis.analyzed_at).toLocaleDateString()} • Latency: <strong>${analysis.response_time_ms}ms</strong> • Server: <code>${analysis.server_header}</code></p>
      </div>
      <div style="display: flex; gap: 1rem; align-items: center;">
        <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.3); padding: 0.8rem 1.2rem; border-radius: 8px; text-align: right;">
          <div style="font-size: 1.3rem; font-weight: 800; color: #a78bfa;">${analysis.estimated_monthly_spend || '$0 / mo'}</div>
          <div style="font-size: 0.75rem; color: #94a3b8;">Est. Tech Budget: ${analysis.budget_tier || 'Bootstrap'}</div>
        </div>
        <div class="grade-box grade-${analysis.security_audit.grade.toLowerCase().replace('+', '-plus')}">
          <div class="grade-letter">${analysis.security_audit.grade}</div>
          <div class="grade-label">Header Check (${analysis.security_audit.score}/100)</div>
        </div>
      </div>
    </div>

    <div class="grid grid-2 gap-lg">
      <section class="card">
        <h2>Detected Technologies (${analysis.tech_count})</h2>
        <div class="tech-grid">
          ${techBadges}
        </div>
      </section>

      <section class="card">
        <h2>HTTP Header Inspection</h2>
        <p class="subtext">${escapeHTML(analysis.security_audit.label || '')}</p>
        <div class="checks-list">
          ${securityChecks}
        </div>
      </section>
    </div>

    <section class="card api-callout-card">
      <div class="flex-between align-center">
        <div>
          <h3>Query ${domain} Programmatically</h3>
          <p>Retrieve this real-time JSON payload instantly via our low-latency B2B REST API.</p>
        </div>
        <a href="/dashboard.html" class="btn btn-secondary">Get API Credentials</a>
      </div>
      <pre class="code-block"><code>curl -X POST "${baseUrl}/api/v1/analyze" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"domain": "${domain}"}'</code></pre>
    </section>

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
</body>
</html>`;
}

function generateSitemapXML(baseUrl = 'http://localhost:3000', customDomains = []) {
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

function generateRobotsTXT(baseUrl = 'http://localhost:3000') {
  return `User-agent: *
Allow: /
Allow: /report/
Allow: /dashboard.html

Sitemap: ${baseUrl}/sitemap.xml`;
}

function generateRSSXML(baseUrl = 'http://localhost:3000') {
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

function generateBadgeSVG(domain, grade = 'A+', score = 100, latency = 50) {
  const color = (grade === 'A+' || grade === 'A') ? '#10b981' : (grade === 'B' ? '#f59e0b' : '#ef4444');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="28" viewBox="0 0 220 28" fill="none">
  <rect width="220" height="28" rx="6" fill="#0f172a" stroke="#1e293b"/>
  <text x="10" y="18" fill="#94a3b8" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600">StackRadar</text>
  <rect x="80" y="4" width="70" height="20" rx="4" fill="${color}" fill-opacity="0.15" stroke="${color}" stroke-opacity="0.4"/>
  <text x="115" y="18" fill="${color}" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="800" text-anchor="middle">Grade ${grade}</text>
  <text x="160" y="18" fill="#64748b" font-family="Fira Code, monospace" font-size="10">${latency}ms</text>
</svg>`;
}

module.exports = {
  POPULAR_DOMAINS,
  generateReportHTML,
  generateSitemapXML,
  generateRobotsTXT,
  generateRSSXML,
  generateBadgeSVG,
  escapeHTML,
  toCsv
};
