// StackRadar Interactive Logic

const CODE_SNIPPETS = {
  curl: `curl -X POST "https://stackradar.io/api/v1/analyze" \\
  -H "Authorization: Bearer sr_live_demo_sandbox_8888" \\
  -H "Content-Type: application/json" \\
  -d '{"domain": "github.com"}'`,
  
  js: `const response = await fetch("https://stackradar.io/api/v1/analyze", {
  method: "POST",
  headers: {
    "Authorization": "Bearer sr_live_demo_sandbox_8888",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ domain: "github.com" })
});
const data = await response.json();
console.log(data);`,

  python: `import requests

url = "https://stackradar.io/api/v1/analyze"
headers = {
    "Authorization": "Bearer sr_live_demo_sandbox_8888",
    "Content-Type": "application/json"
}
payload = {"domain": "github.com"}

response = requests.post(url, json=payload, headers=headers)
print(response.json())`,

  go: `package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
)

func main() {
	url := "https://stackradar.io/api/v1/analyze"
	var jsonStr = []byte(\`{"domain":"github.com"}\`)
	req, _ := http.NewRequest("POST", url, bytes.NewBuffer(jsonStr))
	req.Header.Set("Authorization", "Bearer sr_live_demo_sandbox_8888")
	req.Header.Set("Content-Type", "application/json")

	client := &http.Client{}
	resp, _ := client.Do(req)
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	fmt.Println(string(body))
}`
};

document.addEventListener('DOMContentLoaded', () => {
  initHeroScanner();
  initSandboxForm();
  loadSystemStats();
});

// Quick domain scan chip helper
function quickScan(domain) {
  const input = document.getElementById('domain-input');
  const form = document.getElementById('hero-scanner-form');
  if (input && form) {
    input.value = domain;
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  }
}

// Code snippet switcher
function switchCodeTab(lang) {
  const codeBox = document.getElementById('code-snippet-box');
  const tabs = document.querySelectorAll('.code-tab');
  
  if (codeBox && CODE_SNIPPETS[lang]) {
    codeBox.querySelector('code').textContent = CODE_SNIPPETS[lang];
    tabs.forEach(tab => {
      if (tab.getAttribute('onclick')?.includes(lang)) {
        tab.classList.add('active');
      } else {
        tab.classList.remove('active');
      }
    });
  }
}

// Hero Scanner Logic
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

    btnText.textContent = '⚡ Scanning Domain...';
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
      btnText.textContent = '⚡ Scan Domain';
      scanBtn.disabled = false;
    }
  });
}

function renderScanResults(data, container) {
  const techBadges = data.tech_stack.length > 0
    ? data.tech_stack.map(t => `<span class="tech-tag">⚡ ${t.name} <small>(${t.category})</small></span>`).join('')
    : '<div style="color: var(--text-dim);">No public client-side framework detected or headers hidden.</div>';

  container.innerHTML = `
    <div class="flex-between align-center" style="margin-bottom: 1.4rem;">
      <div>
        <span class="status-badge ${data.status}">${data.status.toUpperCase()}</span>
        <h2 style="display: inline-block; margin-left: 0.6rem; vertical-align: middle;">${data.domain}</h2>
        <p style="margin-top: 0.3rem;">Response Latency: <strong>${data.response_time_ms}ms</strong> • Server: <code>${data.server_header}</code></p>
      </div>
      <div class="grade-box grade-${data.security_audit.grade.toLowerCase().replace('+', '-plus')}">
        <div class="grade-letter">${data.security_audit.grade}</div>
        <div class="grade-label">Security Grade (${data.security_audit.score}/100)</div>
      </div>
    </div>

    <div style="margin-bottom: 1.4rem;">
      <h4 style="margin-bottom: 0.7rem; color: var(--text-main);">Detected Technology Stack (${data.tech_count})</h4>
      <div class="tech-grid">${techBadges}</div>
    </div>

    <div style="margin-top: 1.8rem; text-align: right; border-top: 1px solid var(--border-color); padding-top: 1rem;">
      <a href="/report/${data.domain}" class="btn btn-secondary btn-sm" target="_blank">View Full Programmatic SEO Report →</a>
    </div>
  `;

  container.classList.add('active');
  container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// Sandbox API Playground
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
    responseOutput.textContent = '// Querying REST API...';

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

// API Key Provision Prompt
async function requestKey(tier = 'free') {
  const email = prompt(`Provision ${tier.toUpperCase()} Tier API Key.\n\nEnter email address:`);
  if (!email || !email.includes('@')) return;

  try {
    const res = await fetch('/api/v1/keys/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, tier })
    });
    const json = await res.json();

    if (json.success) {
      alert(`🎉 API Key Created Successfully!\n\nKey: ${json.data.key}\nTier: ${json.data.tier.toUpperCase()}\nMonthly Quota: ${json.data.quota.toLocaleString()} requests\n\nKey active immediately.`);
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
    alert('API Key copied to clipboard!');
  }
}

// Stats Loader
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
    // Ignore stats error
  }
}
