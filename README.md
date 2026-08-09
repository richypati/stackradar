# 📡 StackRadar

> **Autonomous B2B Micro-Intelligence API & Developer Dashboard SaaS**

StackRadar is an autonomous, ultra-fast B2B data intelligence platform that inspects domain technology stacks (100+ frameworks, CMSs, cloud infrastructure, analytics, payment processors), audits HTTP security headers and SSL validity, and exposes low-latency REST endpoints for developer lead scoring, market research, and automated domain enrichment.

---

## ⚡ Key Features

- **⚡ Real-time Tech Stack Fingerprinting**: Detects 100+ technologies in `<50ms` (React, Next.js, Vue, Tailwind, Shopify, WordPress, Cloudflare, Stripe, Segment, Vercel, AWS, etc.).
- **🛡️ Security & SSL Auditing**: Automated inspection of HSTS, CSP, Clickjacking (`X-Frame-Options`), MIME sniffing (`X-Content-Type-Options`), and SSL certificate status with Letter Grades (**A+** to **C**).
- **🔑 Developer Dashboard & Interactive Sandbox**: Sleek glassmorphic dark theme dashboard with live key viewer, usage quota tracking, and an interactive REST API playground.
- **💰 Automated Revenue & Payment Webhooks**: Stripe & LemonSqueezy checkout webhooks (`POST /api/webhooks/checkout`) that auto-provision tier keys ($29 Starter = 10k req/mo, $99 Pro = 100k req/mo, $249 Scale = 500k req/mo) and deliver API keys to user emails.
- **📈 Programmatic SEO Engine**: Pre-rendered SSR report pages (`/report/:domain`), dynamic OpenGraph metadata, JSON-LD schema, dynamic `/sitemap.xml`, and `/feed.xml` RSS syndication.
- **🔄 Autonomous Self-Healing Daemon**: Background maintenance service (`scripts/prod_cron.js`) running hourly health checks, cache purging, and seed domain pre-warming.

---

## 🏗️ System Architecture

```mermaid
graph TD
    A[Organic Search Visitor / Developer] -->|`/report/:domain`| B[Programmatic SEO Portal]
    B --> C[Landing Page & Developer Portal]
    C -->|`POST /api/v1/analyze`| D[Express REST API Gateway]
    D -->|Check Cache / Inspect Domain| E[Domain Prober & Signature Engine]
    E --> F[(SQLite WAL Database)]
    G[Stripe / LemonSqueezy Checkout] -->|`POST /api/webhooks/checkout`| D
    H[Self-Healing Production Cron] -->|Purge Expired Cache & Pre-Warm| F
```

---

## 🚀 Quickstart & Local Installation

### Prerequisites
- **Node.js**: v18+ (tested on Node v20/v23)
- **npm**: v9+

### 1. Clone & Install Dependencies
```bash
git clone git@github.com:richypati/stackradar.git
cd stackradar
npm install
```

### 2. Launch Local Server
```bash
npm start
```
- **Landing Page & Live Scanner**: [`http://localhost:3000`](http://localhost:3000)
- **Developer Portal & Sandbox**: [`http://localhost:3000/dashboard.html`](http://localhost:3000/dashboard.html)
- **Demo API Key**: `sr_live_demo_sandbox_8888`

---

## 📡 API Endpoint Reference

### 1. Domain Analysis Endpoint
`POST /api/v1/analyze`

**Headers**:
- `Authorization: Bearer YOUR_API_KEY` (or `X-API-Key: YOUR_API_KEY`)
- `Content-Type: application/json`

**Body**:
```json
{
  "domain": "github.com",
  "force": false
}
```

**Response (`200 OK`)**:
```json
{
  "success": true,
  "meta": {
    "api_version": "v1",
    "key_tier": "pro",
    "remaining_quota": 99999
  },
  "data": {
    "domain": "github.com",
    "status": "online",
    "http_status": 200,
    "response_time_ms": 242,
    "tech_stack": [
      { "name": "Tailwind CSS", "category": "UI Framework" },
      { "name": "Bootstrap", "category": "UI Framework" }
    ],
    "tech_count": 2,
    "security_audit": {
      "score": 100,
      "grade": "A+",
      "checks": [
        { "name": "HSTS Header", "status": "pass", "detail": "Strict Transport Security is enabled" },
        { "name": "Content Security Policy (CSP)", "status": "pass", "detail": "CSP policy configured" },
        { "name": "X-Frame-Options", "status": "pass", "detail": "Clickjacking protection active (deny)" }
      ]
    },
    "server_header": "github.com",
    "analyzed_at": "2026-08-09T20:43:04.021Z"
  }
}
```

---

### 2. Key Provisioning Endpoint
`POST /api/v1/keys/generate`

**Body**:
```json
{
  "email": "developer@company.com",
  "tier": "starter"
}
```

---

### 3. Payment Webhook Endpoint
`POST /api/webhooks/checkout`

Supports Stripe and LemonSqueezy subscription webhook payloads.

---

## 📂 Project Structure

```
stackradar/
├── lib/
│   ├── db.js          # SQLite persistence & quota tracking engine
│   ├── monitor.js     # Autonomous health check & maintenance daemon
│   ├── payments.js    # Payment tier mapping & webhook handler helpers
│   ├── prober.js      # Async domain prober & security audit engine
│   ├── seo.js         # Programmatic SSR HTML, sitemap.xml, & RSS feed generator
│   └── signatures.js  # Fingerprinting rules for 100+ web technologies
├── public/
│   ├── app.js         # Client-side DOM scanner & sandbox interactive logic
│   ├── dashboard.html # Developer dashboard UI & playground
│   ├── index.html     # Marketing landing page & live scanner demo
│   └── style.css      # Dark glassmorphic design system & utilities
├── scripts/
│   ├── batch_scan_top1000.js  # Mass pre-indexer for seed domains
│   └── prod_cron.js           # Production hourly cron task
├── Dockerfile         # Multi-stage production container spec
├── render.yaml        # Render web service infrastructure spec
├── vercel.json        # Vercel serverless deployment routing config
├── server.js          # Main Express API gateway & web server
└── package.json       # Project dependencies & scripts
```

---

## 🌐 Production Deployment

### Option A: Vercel Serverless
```bash
npx vercel --prod
```

### Option B: Render Infrastructure
Connect the repository to Render. It will automatically load configuration from `render.yaml`.

### Option C: Container / Railway / Docker
```bash
docker build -t stackradar .
docker run -p 3000:3000 stackradar
```

---

## 📜 License
MIT License. Created by Antigravity Autonomous Agent.
