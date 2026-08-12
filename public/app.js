// StackRadar Client-Side Logic

document.addEventListener('DOMContentLoaded', () => {
  initHeroScanner();
  initSandboxForm();
  initModalCheckoutForm();
  initDashboardPage();
  initOrgManagement();
  loadSystemStats();
  loadDashboardData();
});

// ------------------------------------------------------------------
// Organizations & Team (v6.4.0)
// ------------------------------------------------------------------
let activeOrgId = null;
let activeOrgRole = null;
let orgNameMap = {};
let orgRoleMap = {};

// Same-origin session fetch with the dashboard's 401 → login bounce. All org
// endpoints are gated by the HttpOnly sr_session cookie, so `credentials` must
// be same-origin (the browser default) and every 401 means the session died.
async function orgFetch(path, options = {}) {
  const opts = { ...options, credentials: 'same-origin' };
  if (opts.body && !opts.headers) opts.headers = { 'Content-Type': 'application/json' };
  const res = await fetch(path, opts);
  if (res.status === 401) {
    window.location.replace('/?auth=1');
    throw new Error('Session expired');
  }
  return res;
}

function initOrgManagement() {
  const list = document.getElementById('org-list');
  if (!list) return;

  // Mirrors dashboard-auth.js: an anonymous buyer returning from Stripe lands
  // on /dashboard.html?session_id=... and must not be bounced by a 401 fetch.
  if (new URLSearchParams(window.location.search).has('session_id')) return;

  // Single delegated listener — the container survives innerHTML re-renders,
  // so buttons never accumulate duplicate handlers across loads.
  list.addEventListener('click', handleOrgListClick);

  const createForm = document.getElementById('org-create-form');
  if (createForm) createForm.addEventListener('submit', createOrgSubmit);
  const inviteForm = document.getElementById('org-invite-form');
  if (inviteForm) inviteForm.addEventListener('submit', submitOrgInvite);

  loadOrgs();
}

async function loadOrgs() {
  const list = document.getElementById('org-list');
  if (!list) return;
  try {
    const res = await orgFetch('/api/v1/orgs');
    const orgs = await res.json();
    const rows = Array.isArray(orgs) ? orgs : [];
    orgNameMap = {};
    orgRoleMap = {};
    rows.forEach(o => {
      orgNameMap[o.org_id] = o.name;
      orgRoleMap[o.org_id] = o.role;
    });
    if (rows.length === 0) {
      list.innerHTML = '<div style="color: var(--text-dim); padding: 0.5rem 0;">No organizations yet — create one above.</div>';
    } else {
      list.innerHTML = rows.map(renderOrgRow).join('');
    }
  } catch (err) {
    if (err && err.message === 'Session expired') return;
    list.innerHTML = '<div style="color: var(--danger); padding: 0.5rem 0;">Failed to load organizations.</div>';
  }
  await loadActiveOrgIndicator();
}

function renderOrgRow(org) {
  return `
    <div class="org-row" style="border: 1px solid var(--border-color); border-radius: 8px; padding: 0.8rem 1rem; margin-bottom: 0.7rem;">
      <div class="flex-between align-center" style="gap: 1rem; flex-wrap: wrap;">
        <div style="display: flex; align-items: center; gap: 0.7rem;">
          <strong style="color: #fff;">${escHtml(org.name)}</strong>
          <span class="tech-tag">${escHtml(org.role)}</span>
          <span id="active-tag-${org.org_id}" class="active-tag" style="display: none; font-size: 0.75rem; color: var(--accent); font-weight: 700;">● active</span>
        </div>
        <div style="display: flex; gap: 0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" data-activate-org="${org.org_id}">Activate</button>
          <button type="button" class="btn btn-secondary btn-sm" data-toggle-org="${org.org_id}">Members / Keys</button>
        </div>
      </div>
      <div id="org-details-${org.org_id}" style="display: none; margin-top: 0.8rem; padding-top: 0.8rem; border-top: 1px solid var(--border-color);"></div>
    </div>`;
}

function handleOrgListClick(e) {
  const activateBtn = e.target.closest('[data-activate-org]');
  if (activateBtn) {
    activateOrg(Number(activateBtn.dataset.activateOrg), activateBtn);
    return;
  }
  const toggleBtn = e.target.closest('[data-toggle-org]');
  if (toggleBtn) {
    toggleOrgDetails(Number(toggleBtn.dataset.toggleOrg), toggleBtn);
  }
}

function markActiveOrgRows() {
  document.querySelectorAll('[data-activate-org]').forEach(btn => {
    const tag = document.getElementById(`active-tag-${btn.dataset.activateOrg}`);
    if (tag) tag.style.display = String(activeOrgId) === btn.dataset.activateOrg ? 'inline' : 'none';
  });
}

async function activateOrg(orgId, btn) {
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = 'Activating…';
  try {
    const res = await orgFetch(`/api/v1/orgs/${orgId}/activate`, { method: 'POST' });
    const json = await res.json().catch(() => null);
    if (res.ok) {
      activeOrgId = orgId;
      activeOrgRole = orgRoleMap[orgId] || null;
      showToast(`Org “${orgNameMap[orgId] || `#${orgId}`}” activated`, 'success');
      await loadOrgs();
    } else {
      showToast((json && json.message) || 'Failed to activate org', 'error');
    }
  } catch (err) {
    if (!err || err.message !== 'Session expired') showToast(err.message || 'Failed to activate org', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function toggleOrgDetails(orgId, btn) {
  const panel = document.getElementById(`org-details-${orgId}`);
  if (!panel) return;
  const isHidden = panel.style.display === 'none' || !panel.style.display;
  if (!isHidden) {
    panel.style.display = 'none';
    return;
  }
  panel.style.display = 'block';
  panel.innerHTML = '<div style="color: var(--text-dim); font-size: 0.85rem;">Loading members & keys…</div>';
  btn.disabled = true;
  try {
    const [membersRes, keysRes] = await Promise.all([
      orgFetch(`/api/v1/orgs/${orgId}/members`),
      orgFetch(`/api/v1/orgs/${orgId}/keys`)
    ]);
    if (membersRes.ok && keysRes.ok) {
      const members = await membersRes.json().catch(() => null);
      const keys = await keysRes.json().catch(() => null);
      panel.innerHTML = renderOrgDetails(members, keys);
    } else {
      panel.innerHTML = '<div style="color: var(--danger); font-size: 0.85rem;">Failed to load org details.</div>';
    }
  } catch (err) {
    if (!err || err.message !== 'Session expired') {
      panel.innerHTML = '<div style="color: var(--danger); font-size: 0.85rem;">Failed to load org details.</div>';
    }
  } finally {
    btn.disabled = false;
  }
}

function renderOrgDetails(members, keys) {
  const membersList = Array.isArray(members) && members.length > 0
    ? members.map(m => `
        <div class="flex-between align-center" style="padding: 0.4rem 0; border-bottom: 1px solid var(--border-color);">
          <div>
            <strong>${escHtml(m.name || m.email)}</strong>
            <div style="color: var(--text-dim); font-size: 0.8rem;">${escHtml(m.email)}</div>
          </div>
          <span class="tech-tag">${escHtml(m.role)}</span>
        </div>`).join('')
    : '<div style="color: var(--text-dim); padding: 0.4rem 0; font-size: 0.85rem;">No members yet.</div>';

  const keysList = Array.isArray(keys) && keys.length > 0
    ? keys.map(k => `
        <div class="flex-between align-center" style="padding: 0.4rem 0; border-bottom: 1px solid var(--border-color);">
          <div style="font-family: var(--font-mono); font-size: 0.8rem; color: var(--secondary); word-break: break-all;">${escHtml(k.key)}</div>
          <span class="tech-tag">${escHtml(k.tier)}</span>
        </div>`).join('')
    : '<div style="color: var(--text-dim); padding: 0.4rem 0; font-size: 0.85rem;">No org keys yet.</div>';

  return `
    <div class="grid grid-2" style="gap: 1.5rem;">
      <div>
        <div style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; margin-bottom: 0.4rem;">Members</div>
        ${membersList}
      </div>
      <div>
        <div style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; margin-bottom: 0.4rem;">Org Keys (masked)</div>
        ${keysList}
      </div>
    </div>`;
}

async function refreshActiveOrgDetails() {
  const panel = document.getElementById(`org-details-${activeOrgId}`);
  if (!panel || panel.style.display === 'none') return;
  try {
    const [membersRes, keysRes] = await Promise.all([
      orgFetch(`/api/v1/orgs/${activeOrgId}/members`),
      orgFetch(`/api/v1/orgs/${activeOrgId}/keys`)
    ]);
    if (membersRes.ok && keysRes.ok) {
      const members = await membersRes.json().catch(() => null);
      const keys = await keysRes.json().catch(() => null);
      panel.innerHTML = renderOrgDetails(members, keys);
    }
  } catch (err) {
    // Session expiry handled by the 401 bounce; ignore anything else here.
  }
}

async function loadActiveOrgIndicator() {
  const badge = document.getElementById('active-org-badge');
  if (!badge) return;
  const note = document.getElementById('active-org-note');
  try {
    const res = await orgFetch('/api/v1/auth/me');
    const me = await res.json().catch(() => null);
    const orgId = me && me.org_id != null ? me.org_id : null;
    activeOrgId = orgId;
    activeOrgRole = orgRoleMap[orgId] || null;
    if (orgId != null) {
      const name = orgNameMap[orgId];
      badge.style.display = 'inline-flex';
      badge.textContent = name ? `Active org: ${name} (#${orgId})` : `Active org: #${orgId}`;
      if (note) note.style.display = 'none';
    } else {
      badge.style.display = 'none';
      badge.textContent = '';
      if (note) note.style.display = 'block';
    }
    markActiveOrgRows();
    renderInvitePanel();
  } catch (err) {
    if (err && err.message === 'Session expired') return;
    if (note) note.style.display = 'block';
  }
}

function renderInvitePanel() {
  const wrap = document.getElementById('org-invite-wrap');
  if (!wrap) return;
  if (activeOrgId == null) {
    wrap.style.display = 'none';
    return;
  }
  const isAdmin = activeOrgRole === 'owner' || activeOrgRole === 'admin';
  const membersOnly = document.getElementById('org-invite-members-only');
  const form = document.getElementById('org-invite-form');
  const context = document.getElementById('org-invite-context');
  if (membersOnly) membersOnly.style.display = isAdmin ? 'none' : 'block';
  if (form) form.style.display = isAdmin ? 'flex' : 'none';
  if (context) {
    const name = orgNameMap[activeOrgId];
    context.textContent = name ? `Invite a member to “${name}”:` : `Invite a member to org #${activeOrgId}:`;
  }
  wrap.style.display = 'block';
}

async function createOrgSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('org-name-input');
  const btn = document.getElementById('org-create-btn');
  const name = (input.value || '').trim();
  if (!name) {
    showToast('Enter an org name', 'error');
    return;
  }
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = 'Creating…';
  try {
    const res = await orgFetch('/api/v1/orgs', {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    const json = await res.json().catch(() => null);
    if (res.ok) {
      input.value = '';
      showToast(`Org “${json && json.name ? json.name : name}” created`, 'success');
      await loadOrgs();
    } else {
      showToast((json && json.message) || 'Failed to create org', 'error');
    }
  } catch (err) {
    if (!err || err.message !== 'Session expired') showToast(err.message || 'Failed to create org', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function submitOrgInvite(e) {
  e.preventDefault();
  if (activeOrgId == null) return;
  const emailInput = document.getElementById('org-invite-email');
  const roleSelect = document.getElementById('org-invite-role');
  const errorEl = document.getElementById('org-invite-error');
  const btn = document.getElementById('org-invite-btn');
  const email = (emailInput.value || '').trim();
  const role = roleSelect.value;

  if (errorEl) { errorEl.textContent = ''; errorEl.style.display = 'none'; }
  if (!email || !email.includes('@')) {
    if (errorEl) { errorEl.textContent = 'A valid email address is required.'; errorEl.style.display = 'block'; }
    return;
  }

  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = 'Inviting…';
  try {
    const res = await orgFetch(`/api/v1/orgs/${activeOrgId}/members`, {
      method: 'POST',
      body: JSON.stringify({ email, role })
    });
    const json = await res.json().catch(() => null);
    const msg = json && json.message;
    if (res.ok) {
      emailInput.value = '';
      showToast(`Invited ${json && json.email ? json.email : email} as ${role}`, 'success');
      await refreshActiveOrgDetails();
    } else {
      if (errorEl) { errorEl.textContent = msg || 'Invite failed.'; errorEl.style.display = 'block'; }
    }
  } catch (err) {
    if (err && err.message === 'Session expired') return;
    if (errorEl) { errorEl.textContent = err.message || 'Invite failed.'; errorEl.style.display = 'block'; }
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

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
        resultsContainer.innerHTML = `<div class="card" style="border-color: var(--danger);"><p style="color: var(--danger);">Error: ${escHtml(json.message)}</p></div>`;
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
  const status = String(data.status || '');
  const domain = String(data.domain || '');
  const techBadges = data.tech_stack.length > 0
    ? data.tech_stack.map(t => `<span class="tech-tag"><span class="tech-icon">⚡</span> ${escHtml(t.name)} <small>(${escHtml(t.category)})</small></span>`).join('')
    : '<div style="color: var(--text-dim);">No public client-side framework detected or headers hidden.</div>';

  const spendText = data.estimated_monthly_spend || '$0 / mo';
  const spendTier = data.budget_tier || 'Bootstrap (<$800/mo)';

  container.innerHTML = `
    <div class="flex-between align-center" style="margin-bottom: 1.2rem;">
      <div>
        <span class="status-badge ${escHtml(status)}">${escHtml(status.toUpperCase())}</span>
        <h2 style="display: inline-block; margin-left: 0.6rem; vertical-align: middle;">${escHtml(domain)}</h2>
        <p style="margin-top: 0.3rem;">Response Latency: <strong>${escHtml(data.response_time_ms)}ms</strong> • Server: <code>${escHtml(data.server_header)}</code></p>
      </div>
      <div style="display: flex; gap: 1rem; align-items: center;">
        <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.3); padding: 0.6rem 1rem; border-radius: 8px; text-align: right;">
          <div style="font-size: 1.2rem; font-weight: 800; color: #a78bfa;">${escHtml(spendText)}</div>
          <div style="font-size: 0.75rem; color: var(--text-dim);">${escHtml(spendTier)}</div>
        </div>
        <div class="grade-box grade-${escHtml(data.security_audit.grade.toLowerCase().replace('+', '-plus'))}">
          <div class="grade-letter">${escHtml(data.security_audit.grade)}</div>
          <div class="grade-label">Header Check (${escHtml(data.security_audit.score)}/100)</div>
        </div>
      </div>
    </div>

    <div style="margin-bottom: 1.2rem;">
      <h4 style="margin-bottom: 0.6rem;">Detected Technology Stack (${escHtml(data.tech_count)})</h4>
      <div class="tech-grid">${techBadges}</div>
    </div>

    <div style="margin-top: 1.5rem; text-align: right;">
      <a href="/report/${escHtml(domain)}" class="btn btn-secondary btn-sm" target="_blank">View Full SEO Report Page →</a>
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
  const icon = document.createElement('span');
  icon.textContent = type === 'success' ? '⚡' : '⚠️';
  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(icon);
  toast.appendChild(text);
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
