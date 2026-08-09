// StackRadar Client-Side Logic

document.addEventListener('DOMContentLoaded', () => {
  initHeroScanner();
  initSandboxForm();
  loadSystemStats();
});

// 1. Hero Live Scanner Handler
function initHeroScanner() {
  const form = document.getElementById('hero-scanner-form');
  if (!form) return;

  const domainInput = document.getElementById('domain-input');
  const scanBtn = document.getElementById('scan-btn');
  const btnText = document.getElementById('scan-btn-text');
  const resultsContainer = document.getElementById('live-result');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const domain = domainInput.value.trim();
    if (!domain) return;

    btnText.textContent = 'Scanning...';
    scanBtn.disabled = true;

    try {
      const res = await fetch('/api/v1/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain })
      });
      const json = await res.json();

      if (json.success) {
        renderScanResults(json.data, resultsContainer);
      } else {
        resultsContainer.innerHTML = `<div class="card" style="border-color: var(--danger);"><p style="color: var(--danger);">Error: ${json.message}</p></div>`;
        resultsContainer.classList.add('active');
      }
    } catch (err) {
      resultsContainer.innerHTML = `<div class="card" style="border-color: var(--danger);"><p style="color: var(--danger);">Connection Error: Could not inspect domain.</p></div>`;
      resultsContainer.classList.add('active');
    } finally {
      btnText.textContent = 'Scan Domain';
      scanBtn.disabled = false;
    }
  });
}

function renderScanResults(data, container) {
  const techBadges = data.tech_stack.length > 0
    ? data.tech_stack.map(t => `<span class="tech-tag"><span class="tech-icon">⚡</span> ${t.name} <small>(${t.category})</small></span>`).join('')
    : '<div style="color: var(--text-dim);">No public client-side framework detected or headers hidden.</div>';

  container.innerHTML = `
    <div class="flex-between align-center" style="margin-bottom: 1.2rem;">
      <div>
        <span class="status-badge ${data.status}">${data.status.toUpperCase()}</span>
        <h2 style="display: inline-block; margin-left: 0.6rem; vertical-align: middle;">${data.domain}</h2>
        <p style="margin-top: 0.3rem;">Response Latency: <strong>${data.response_time_ms}ms</strong> • Server: <code>${data.server_header}</code></p>
      </div>
      <div class="grade-box grade-${data.security_audit.grade.toLowerCase().replace('+', '-plus')}">
        <div class="grade-letter">${data.security_audit.grade}</div>
        <div class="grade-label">Security (${data.security_audit.score}/100)</div>
      </div>
    </div>

    <div style="margin-bottom: 1.2rem;">
      <h4 style="margin-bottom: 0.6rem;">Detected Technology Stack (${data.tech_count})</h4>
      <div class="tech-grid">${techBadges}</div>
    </div>

    <div style="margin-top: 1.5rem; text-align: right;">
      <a href="/report/${data.domain}" class="btn btn-secondary btn-sm" target="_blank">View Full SEO Report Page →</a>
    </div>
  `;

  container.classList.add('active');
}

// 2. Interactive Sandbox API Playground
function initSandboxForm() {
  const form = document.getElementById('sandbox-form');
  if (!form) return;

  const bodyInput = document.getElementById('sandbox-body');
  const responseOutput = document.getElementById('sandbox-response');
  const submitBtn = document.getElementById('sandbox-submit');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let payload;
    try {
      payload = JSON.parse(bodyInput.value);
    } catch (err) {
      responseOutput.textContent = '// Invalid JSON payload syntax in request box!';
      return;
    }

    submitBtn.disabled = true;
    responseOutput.textContent = '// Fetching live response payload from REST API...';

    const apiKey = document.getElementById('dash-key-display')?.value || 'sr_live_demo_sandbox_8888';

    try {
      const res = await fetch('/api/v1/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      responseOutput.textContent = JSON.stringify(json, null, 2);
    } catch (err) {
      responseOutput.textContent = `// API Error: ${err.message}`;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

// 3. API Key Generation Request Prompt
async function requestKey(tier = 'free') {
  if (tier !== 'free') {
    const email = prompt(`Subscribe to ${tier.toUpperCase()} Tier.\n\nEnter your email address to link your Stripe subscription & API Key:`);
    if (!email || !email.includes('@')) return;

    try {
      const res = await fetch('/api/webhooks/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_email: email, plan_tier: tier })
      });
      const json = await res.json();
      if (json.success) {
        alert(`🎉 Stripe Payment Received & Key Activated!\n\nEmail: ${json.email}\nTier: ${json.tier.toUpperCase()}\nKey: ${json.key_provisioned}\nQuota: ${json.quota.toLocaleString()} requests/month\n\nDirecting to Developer Dashboard...`);
        window.location.href = '/dashboard.html';
      }
    } catch (err) {
      alert(`Payment processing failed: ${err.message}`);
    }
    return;
  }

  const email = prompt(`Provision FREE Tier API Key.\n\nEnter your email address:`);
  if (!email || !email.includes('@')) return;

  try {
    const res = await fetch('/api/v1/keys/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, tier: 'free' })
    });
    const json = await res.json();

    if (json.success) {
      alert(`🎉 Free API Key Created!\n\nKey: ${json.data.key}\nMonthly Quota: 250 requests\n\nDirecting to Developer Dashboard...`);
      window.location.href = '/dashboard.html';
    } else {
      alert(`Error: ${json.message}`);
    }
  } catch (err) {
    alert(`Key generation failed: ${err.message}`);
  }
}

function createNewKeyModal() {
  requestKey('starter');
}

function copyApiKey() {
  const keyInput = document.getElementById('dash-key-display');
  if (keyInput) {
    keyInput.select();
    navigator.clipboard.writeText(keyInput.value);
    const copyBtn = document.querySelector("button[onclick='copyApiKey()']");
    if (copyBtn) {
      const origText = copyBtn.textContent;
      copyBtn.textContent = '✓ Copied!';
      copyBtn.style.borderColor = 'var(--accent)';
      copyBtn.style.color = 'var(--accent)';
      setTimeout(() => {
        copyBtn.textContent = origText;
        copyBtn.style.borderColor = '';
        copyBtn.style.color = '';
      }, 2000);
    }
  }
}

// 4. Load System Performance Stats
async function loadSystemStats() {
  try {
    const res = await fetch('/api/v1/system/stats');
    const json = await res.json();
    if (json.success) {
      const latencyElem = document.getElementById('system-latency');
      const domainsElem = document.getElementById('system-domains');
      if (latencyElem) latencyElem.textContent = `${json.data.avgLatencyMs} ms`;
      if (domainsElem) domainsElem.textContent = `${json.data.totalCached} Domains`;
    }
  } catch (err) {
    // Ignore offline demo stats error
  }
}
