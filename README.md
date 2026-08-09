# 📡 StackRadar — Autonomous B2B Micro-Intelligence SaaS Suite

[![CI Pipeline](https://github.com/richypati/stackradar/actions/workflows/ci.yml/badge.svg)](https://github.com/richypati/stackradar/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-v3.0.0-blue.svg)](https://github.com/richypati/stackradar/releases/tag/v3.0.0)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

StackRadar is an autonomous B2B SaaS platform that performs real-time technology stack fingerprinting, estimated monthly software budget calculations ($/mo), SSL security auditing, reverse IP visitor identification, and competitor tracking.

---

## ⚡ Key Features Matrix

- 🎯 **Technology Fingerprinting**: Detects 50+ modern frameworks, analytics, CDNs, payments, and CMS tools.
- 💰 **Estimated Monthly Tech Budget ($/mo)**: Calculates monthly tech spend (Enterprise `$3k+/mo`, Growth `$800-$3k/mo`, Bootstrap `<$800/mo`).
- 🎯 **Decision-Maker Contact Finder**: Automatically generates role-based corporate contact emails (`cto@`, `engineering@`, `sales@`).
- 📊 **Mass Batch CSV Exporter (`/batch.html`)**: Enrich 50+ domains simultaneously and export formatted CSV lead lists.
- 👁️ **Reverse IP Anonymous Visitor Identifier (`/radar.html`)**: 1-line JS tracker (`radar.js`) for corporate traffic lead feeds.
- 🔔 **Competitor Change Tracker (`/alerts.html`)**: Monitor competitor tech stack installs & removals.
- 🛡️ **Dynamic SVG Trust Badges**: Real-time vector security badges (`/api/v1/badge/:domain.svg`).
- 💳 **Production Stripe Gateway**: Connected to official Stripe Checkout Session API for subscription payments.

---

## 🏗️ Tech Stack Architecture

```
[ Frontend: Glassmorphic Vanilla Web UI + SVG Engine ]
                       │
                       ▼
[ Node.js + Express REST API Server (server.js) ]
                       │
         ┌─────────────┴─────────────┐
         ▼                           ▼
[ Prober Engine (lib/prober.js) ]  [ SQLite DB Engine (lib/db.js) ]
  • HTTP/HTTPS Header Probing       • API Key Quotas
  • Tech Fingerprint Matching       • Domain Cache
  • SSRF Defense Validator          • Visitor & Alert Logs
```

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
