// StackRadar Client-Side Logic

document.addEventListener('DOMContentLoaded', () => {
  initHeroScanner();
  initSandboxForm();
  initModalCheckoutForm();
  initDashboardPage();
  loadSystemStats();
  loadDashboardData();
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

    resultsContainer.innerHTML = `
      <div class="card" style="margin-top: 1.5rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem;">
          <div>
            <div class="skeleton" style="width: 180px; height: 28px; margin-bottom: 0.5rem;"></div>
            <div class="skeleton" style="width: 280px; height: 16px;"></div>
          </div>
          <div class="skeleton" style="width: 90px; height: 90px; border-radius: 12px;"></div>
        </div>
        <div class="skeleton" style="width: 100%; height: 60px;"></div>
      </div>
    `;
    resultsContainer.classList.add('active');
    resultsContainer.style.display = 'block';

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

  const spendText = data.estimated_monthly_spend || '$0 / mo';
  const spendTier = data.budget_tier || 'Bootstrap (<$800/mo)';

  container.innerHTML = `
    <div class="flex-between align-center" style="margin-bottom: 1.2rem;">
      <div>
        <span class="status-badge ${data.status}">${data.status.toUpperCase()}</span>
        <h2 style="display: inline-block; margin-left: 0.6rem; vertical-align: middle;">${data.domain}</h2>
        <p style="margin-top: 0.3rem;">Response Latency: <strong>${data.response_time_ms}ms</strong> • Server: <code>${data.server_header}</code></p>
      </div>
      <div style="display: flex; gap: 1rem; align-items: center;">
        <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.3); padding: 0.6rem 1rem; border-radius: 8px; text-align: right;">
          <div style="font-size: 1.2rem; font-weight: 800; color: #a78bfa;">${spendText}</div>
          <div style="font-size: 0.75rem; color: var(--text-dim);">${spendTier}</div>
        </div>
        <div class="grade-box grade-${data.security_audit.grade.toLowerCase().replace('+', '-plus')}">
          <div class="grade-letter">${data.security_audit.grade}</div>
          <div class="grade-label">Header Check (${data.security_audit.score}/100)</div>
        </div>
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

  const endpointDisplay = document.getElementById('sandbox-endpoint-display');
  if (endpointDisplay) {
    endpointDisplay.value = `POST ${window.location.origin}/api/v1/analyze`;
  }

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

const PLAN_DETAILS = {
  free: { title: 'Free Developer Access', price: '$0 <span>/ mo</span>', quota: '250 calls/mo' },
  starter: { title: 'Starter Subscription', price: '$29 <span>/ mo</span>', quota: '10,000 calls/mo' },
  pro: { title: 'Pro Subscription', price: '$99 <span>/ mo</span>', quota: '100,000 calls/mo' },
  scale: { title: 'Scale Subscription', price: '$249 <span>/ mo</span>', quota: '500,000 calls/mo' }
};

function requestKey(tier = 'starter') {
  openCheckoutModal(tier);
}

function openCheckoutModal(tier = 'starter') {
  const modal = document.getElementById('checkout-modal');
  const formState = document.getElementById('modal-form-state');
  const successState = document.getElementById('modal-success-state');
  const planInfo = PLAN_DETAILS[tier] || PLAN_DETAILS.starter;

  if (!modal) return;

  if (formState) formState.style.display = 'block';
  if (successState) successState.style.display = 'none';

  document.getElementById('modal-selected-tier').value = tier;
  document.getElementById('modal-tier-badge').textContent = `${tier.toUpperCase()} TIER`;
  document.getElementById('modal-plan-title').textContent = planInfo.title;
  document.getElementById('modal-plan-price').innerHTML = planInfo.price;

  modal.style.display = 'flex';
}

function closeCheckoutModal() {
  const modal = document.getElementById('checkout-modal');
  if (modal) modal.style.display = 'none';
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container') || document.body;
  const toast = document.createElement('div');
  toast.className = `toast-item ${type}`;
  toast.innerHTML = `<span>${type === 'success' ? '⚡' : '⚠️'}</span> <span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

function copyModalKey(btn) {
  const keyInput = document.getElementById('modal-key-output');
  if (keyInput) {
    keyInput.select();
    navigator.clipboard.writeText(keyInput.value);
    if (btn) {
      btn.textContent = '✓ Copied!';
      btn.style.color = 'var(--accent)';
      setTimeout(() => {
        btn.textContent = 'Copy';
        btn.style.color = '';
      }, 2000);
    }
  }
}

async function loadKeyQuotaStats(key) {
  if (!key) return;
  try {
    const res = await fetch(`/api/v1/keys/verify?key=${encodeURIComponent(key)}`);
    const json = await res.json();
    if (json.success && json.data) {
      const { current_usage, monthly_quota, tier } = json.data;
      const quotaText = document.getElementById('quota-text');
      const quotaBar = document.getElementById('quota-bar');
      
      if (quotaText) {
        quotaText.textContent = `${current_usage.toLocaleString()} / ${monthly_quota.toLocaleString()} (${tier.toUpperCase()})`;
      }
      if (quotaBar) {
        const pct = Math.min(100, Math.max(1, (current_usage / monthly_quota) * 100));
        quotaBar.style.width = `${pct}%`;
      }
    }
  } catch (err) {
    // Ignore verification errors
  }
}

function formatTimestamp(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}

function escHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadDashboardData() {
  const keyUsageRows = document.getElementById('key-usage-rows');
  const requestRows = document.getElementById('request-rows');
  const webhookRows = document.getElementById('webhook-rows');

  const fetches = [
    keyUsageRows ? fetch('/api/v1/system/usage').then(r => r.json()) : Promise.resolve(null),
    requestRows ? fetch('/api/v1/system/requests').then(r => r.json()) : Promise.resolve(null),
    webhookRows ? fetch('/api/v1/system/webhooks').then(r => r.json()) : Promise.resolve(null),
  ];

  try {
    const [usage, requests, webhooks] = await Promise.all(fetches);

    if (keyUsageRows && usage && usage.success && Array.isArray(usage.data)) {
      if (usage.data.length === 0) {
        keyUsageRows.innerHTML = '<tr><td colspan="4" style="padding: 1rem; color: var(--text-dim);">No API key usage recorded yet.</td></tr>';
      } else {
        keyUsageRows.innerHTML = usage.data.map(row => `
          <tr style="border-bottom: 1px solid var(--border-color);">
            <td style="padding: 0.6rem; font-family: var(--font-mono); font-size: 0.8rem; color: var(--secondary);">${escHtml(row.key)}</td>
            <td style="padding: 0.6rem;">${escHtml(row.user_email)}</td>
            <td style="padding: 0.6rem;"><span class="tech-tag">${escHtml(row.tier)}</span></td>
            <td style="padding: 0.6rem;">${Number(row.current_usage || 0).toLocaleString()} / ${Number(row.monthly_quota || 0).toLocaleString()}</td>
          </tr>`).join('');
      }
    }

    if (requestRows && requests && requests.success && Array.isArray(requests.data)) {
      if (requests.data.length === 0) {
        requestRows.innerHTML = '<tr><td colspan="4" style="padding: 1rem; color: var(--text-dim);">No API requests recorded yet.</td></tr>';
      } else {
        requestRows.innerHTML = requests.data.map(row => `
          <tr style="border-bottom: 1px solid var(--border-color);">
            <td style="padding: 0.6rem; font-family: var(--font-mono); font-size: 0.85rem;">${escHtml(row.domain)}</td>
            <td style="padding: 0.6rem;">
              <span class="status-badge ${row.status_code === 200 ? 'online' : 'error'}">${row.status_code}</span>
            </td>
            <td style="padding: 0.6rem;">${Number(row.response_time_ms || 0)} ms</td>
            <td style="padding: 0.6rem; color: var(--text-dim); font-size: 0.85rem;">${formatTimestamp(row.created_at)}</td>
          </tr>`).join('');
      }
    }

    if (webhookRows && webhooks && webhooks.success && Array.isArray(webhooks.data)) {
      if (webhooks.data.length === 0) {
        webhookRows.innerHTML = '<tr><td colspan="4" style="padding: 1rem; color: var(--text-dim);">No webhook deliveries yet.</td></tr>';
      } else {
        webhookRows.innerHTML = webhooks.data.map(row => `
          <tr style="border-bottom: 1px solid var(--border-color);">
            <td style="padding: 0.6rem; font-family: var(--font-mono); font-size: 0.85rem;">${escHtml(row.domain)}</td>
            <td style="padding: 0.6rem; font-family: var(--font-mono); font-size: 0.8rem; color: var(--text-dim); word-break: break-all;">${escHtml(row.webhook_url)}</td>
            <td style="padding: 0.6rem;">
              <span class="status-badge ${row.status === 200 ? 'online' : 'error'}">${row.status}</span>
            </td>
            <td style="padding: 0.6rem; color: var(--text-dim); font-size: 0.85rem;">${formatTimestamp(row.created_at)}</td>
          </tr>`).join('');
      }
    }
  } catch (err) {
    // Ignore dashboard data load errors — tables show the loading placeholder
  }
}

async function initDashboardPage() {
  const keyDisplay = document.getElementById('dash-key-display');
  if (!keyDisplay) return;

  const urlParams = new URLSearchParams(window.location.search);
  const sessionId = urlParams.get('session_id');
  const email = urlParams.get('email');
  const tier = urlParams.get('tier') || 'starter';

  if (sessionId && email) {
    try {
      const res = await fetch('/api/webhooks/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_email: email, plan_tier: tier })
      });
      const json = await res.json();
      if (json.success && json.key_provisioned) {
        const key = json.key_provisioned;
        localStorage.setItem('stackradar_api_key', key);
        keyDisplay.value = key;
        showToast(`🎉 Payment Confirmed! ${tier.toUpperCase()} Key Activated: ${key}`, 'success');
        window.history.replaceState({}, document.title, window.location.pathname);
        loadKeyQuotaStats(key);
        return;
      }
    } catch (err) {
      console.error('[Dashboard Session Verify Error]', err);
    }
  }

  const savedKey = localStorage.getItem('stackradar_api_key');
  if (savedKey) {
    keyDisplay.value = savedKey;
    loadKeyQuotaStats(savedKey);
  } else {
    loadKeyQuotaStats(keyDisplay.value);
  }
}

function initModalCheckoutForm() {
  const modalForm = document.getElementById('modal-checkout-form');
  if (!modalForm) return;

  modalForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const emailInput = document.getElementById('modal-email-input');
    const tierInput = document.getElementById('modal-selected-tier');
    const submitBtn = document.getElementById('modal-submit-btn');

    const email = emailInput.value.trim();
    const tier = tierInput.value || 'starter';

    if (!email || !email.includes('@')) return;

    submitBtn.disabled = true;
    submitBtn.textContent = '⚡ Redirecting to Stripe Gateway...';

    try {
      const res = await fetch('/api/v1/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, tier })
      });
      const json = await res.json();

      if (json.success) {
        if (json.stripe_url) {
          showToast('Redirecting to Stripe Secure Checkout...', 'success');
          window.location.href = json.stripe_url;
          return;
        }

        const key = json.key_provisioned || (json.data && json.data.key);
        if (key) {
          localStorage.setItem('stackradar_api_key', key);
        }

        const formState = document.getElementById('modal-form-state');
        const successState = document.getElementById('modal-success-state');
        const keyOutput = document.getElementById('modal-key-output');

        if (formState) formState.style.display = 'none';
        if (successState) successState.style.display = 'block';
        if (keyOutput) keyOutput.value = key;

        showToast('Free API Key Activated!', 'success');
      } else {
        showToast(json.message || 'Checkout failed', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Checkout failed', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '🔒 Complete Secure Checkout';
    }
  });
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
    const [statsRes, latencyRes] = await Promise.all([
      fetch('/api/v1/system/stats'),
      fetch('/api/v1/system/latency'),
    ]);
    const statsJson = await statsRes.json();
    let latencyMs = null;
    try {
      const latencyJson = await latencyRes.json();
      if (latencyJson.success && Array.isArray(latencyJson.data) && latencyJson.data.length > 0) {
        const latest = latencyJson.data[0];
        if (latest && typeof latest.avg_latency_ms === 'number') {
          latencyMs = Math.round(latest.avg_latency_ms);
        }
      }
    } catch (err) {
      // fall back to aggregate stats latency below
    }
    if (statsJson.success) {
      const latencyElem = document.getElementById('system-latency');
      const domainsElem = document.getElementById('system-domains');
      if (latencyElem) latencyElem.textContent = `${latencyMs ?? statsJson.data.avgLatencyMs} ms`;
      if (domainsElem) domainsElem.textContent = `${statsJson.data.totalCached} Domains`;
    }
  } catch (err) {
    // Ignore offline demo stats error
  }
}
