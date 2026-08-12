# 📡 StackRadar — Autonomous B2B Micro-Intelligence SaaS Suite

[![CI Pipeline](https://github.com/richypati/stackradar/actions/workflows/ci.yml/badge.svg)](https://github.com/richypati/stackradar/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-v6.0.0-blue.svg)](https://github.com/richypati/stackradar/releases/tag/v6.0.0)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

StackRadar is an autonomous B2B SaaS platform that performs real-time technology stack fingerprinting, estimated monthly software budget calculations ($/mo), HTTP security header checking, visitor activity tracking, and competitor tracking.

---

## ⚡ Key Features Matrix

- 🎯 **Technology Fingerprinting**: Detects 50+ modern frameworks, analytics, CDNs, payments, and CMS tools.
- 💰 **Estimated Monthly Tech Budget ($/mo)**: Calculates monthly tech spend (Enterprise `$3k+/mo`, Growth `$800-$3k/mo`, Bootstrap `<$800/mo`).
- 📊 **Mass Batch CSV Exporter (`/batch.html`)**: Enrich 50+ domains simultaneously and export formatted CSV lead lists.
- 👁️ **Visitor Activity Feed (`/radar.html`)**: 1-line JS snippet (`radar.js`) that records the domains, IPs, page paths, and estimated spend of your site's visitors.
- 🔔 **Competitor Change Tracker (`/alerts.html`)**: Monitor competitor tech stack installs & removals.
- 🛡️ **Dynamic SVG Trust Badges**: Real-time vector security badges (`/api/v1/badge/:domain.svg`).
- 💳 **Production Stripe Gateway**: Connected to official Stripe Checkout Session API for subscription payments.

---

## 🏗️ Tech Stack Architecture

```
[ Workers Static Assets (public/ — Vanilla Web UI + SVG Engine) ]
                       │
                       ▼
[ Cloudflare Worker (src/index.ts — fetch() handler + routes.ts) ]
                       │
         ┌─────────────┴─────────────┐
         ▼                           ▼
[ Prober Engine (lib/prober.ts) ]  [ D1 SQLite DB (lib/db.ts) ]
  • HTTP/HTTPS Header Probing       • API Key Quotas
  • Tech Fingerprint Matching       • Domain Cache
  • SSRF Defense Validator          • Visitor & Alert Logs
                       │
[ Cron Triggers (lib/maintenance.ts) ]
  • 30-min cache maintenance
  • Hourly prod-cron (batch pre-index)
```

---

## 🌐 Live Deployment

Production runs on Cloudflare Workers: **https://stackradar.stackradarapp.workers.dev**

> **Runtime strategy (Phase 5):** the Cloudflare Worker is the **single production runtime**; the Express/Node build is the **dev/test harness** and optional self-host. The cross-runtime **contract suite** (`test/contract.test.js`) boots both and gates runtime parity. New features land in `workers/` first. See [`docs/runtime-strategy.md`](docs/runtime-strategy.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## 🚀 Quickstart Local Setup

1. **Clone Repository**:
   ```bash
   git clone https://github.com/richypati/stackradar.git
   cd stackradar
   ```

2. **Install Dependencies**:
   ```bash
   npm install
   ```

3. **Start Development Server**:
   ```bash
   npm run dev
   ```

4. **Run Automated Test Suite**:
   ```bash
   npm test
   ```

---

## 📄 License & Author

Copyright © 2026 StackRadar Inc. Licensed under the [MIT License](LICENSE).
Owned & Maintained by `richypati/stackradar`.
