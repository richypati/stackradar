# 📜 StackRadar Changelog

All notable changes to the StackRadar Autonomous B2B SaaS platform are documented in this file.

---

## [v3.0.0] - 2026-08-09 (StackRadar 3.0 Platform Upgrade)

### Added
- **Decision-Maker Contact Finder**: Added `contact_emails` role array generation (`cto@`, `engineering@`, `sales@`, `contact@`) across single scans, report pages, batch exports, and API.
- **Estimated Monthly Tech Budget Calculator ($/mo)**: Mapped 50+ technology signatures to monthly software costs ($/mo) and calculated budget tiers (Enterprise `$3k+/mo`, Growth `$800-$3k/mo`, Bootstrap `<$800/mo`).
- **Reverse IP Anonymous Visitor Identifier (`/radar.html`)**: Added lightweight `radar.js` tracking snippet and `POST /api/v1/visitor/identify` endpoint.
- **Competitor Tech Change Tracker (`/alerts.html`)**: Added competitor monitoring dashboard and `POST /api/v1/alerts/track` endpoint.
- **Zapier & CRM Webhooks**: Added `POST /api/v1/webhooks/trigger` route for automated CRM lead dispatching.
- **Automated Test Suite**: Added `npm test` (`test/app.test.js`) verifying SSRF defense, domain normalization, signature matching, and XSS sanitization.
- **GitHub Actions CI Pipeline**: Added `.github/workflows/ci.yml` for automated testing on push and pull requests.

---

## [v2.0.0] - 2026-08-09 (Micro-SaaS Product & Growth Engine Expansion)

### Added
- **Mass Batch Domain CSV Exporter (`/batch.html`)**: Support for 50-domain bulk enrichment and formatted CSV lead downloads.
- **Dynamic SVG Trust Badges**: Dynamic vector badge generator (`/api/v1/badge/:domain.svg`).
- **Developer API Documentation & SDK Generator (`/docs.html`)**: Interactive cURL, Node.js, Python, Go, PHP code generators.
- **Manifest V3 Chrome Extension Payload**: Added `manifest.json` and `popup.html` extension files.

---

## [v1.0.0] - 2026-08-09 (Initial Release)

### Added
- Initial deployment of StackRadar single-domain tech scanner, SQLite caching, Security Grade Audit, and Stripe Checkout Session integration.
