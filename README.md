# Aegis Bank – eKYC, Operations & Open API

A business analysis portfolio project for **Aegis Bank**, a fictional Vietnamese retail bank. It combines working prototypes (web, backend services and a native iOS app) with a full requirements, design and test documentation set for four banking modules.

- **Live demo:** [handao2303.github.io/aegis-ekyc-ui](https://handao2303.github.io/aegis-ekyc-ui/)
- **BA case study (2-minute read):** [handao2303.github.io/aegis-ekyc-ui/case-study/](https://handao2303.github.io/aegis-ekyc-ui/case-study/)
- **Documentation:** [`docs/`](docs/README.md) (Vietnamese, with English domain terms)

> **Disclaimer.** All names, ID numbers, card numbers and account numbers are fictional. Camera, NFC, liveness and verification results are simulated. The GitHub Pages build runs without a backend.

## Table of contents

- [Modules](#modules)
- [Live demo](#live-demo)
- [Documentation](#documentation)
- [Getting started](#getting-started)
- [Running with the backend](#running-with-the-backend)
- [Testing on iPhone](#testing-on-iphone)
- [Deployment](#deployment)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Design system](#design-system)
- [Jira traceability](#jira-traceability)

## Modules

| # | Module | What it covers | Prototype | Jira |
|---|---|---|---|---|
| 1 | **eKYC – online account opening** | Consent, phone OTP, ID capture and OCR, NFC chip reading, KYC profile (FATCA, beneficial owner), liveness and face match, REFER handling, maker-checker review, Core Banking integration (CIF, asynchronous account opening, retry and dead-letter), digital banking setup | Customer app `/app/`, Compliance back-office `/compliance/`, Account opening ops `/account-opening/`, [`server/`](server/README.md), [Aegis Scan iOS app](ios/AegisScan/README.md) | [SCRUM-69](https://baohandao2303.atlassian.net/browse/SCRUM-69) |
| 2 | **Reconciliation** | File ingestion, EXACT / FUZZY / N:1 matching, exceptions with AI root-cause suggestions, data lineage, maker-checker GL posting | `/reconciliation/`, [`services/reconciliation`](services/reconciliation/README.md) | [SCRUM-7](https://baohandao2303.atlassian.net/browse/SCRUM-7) |
| 3 | **Credit limit** | ISO 8583 authorization monitor, card limit profiles, Smart Fallback, Temporary Limit Boost, fraud alerts | `/credit-limit/`, card screens in `/app/` | [SCRUM-8](https://baohandao2303.atlassian.net/browse/SCRUM-8) |
| 4 | **Open API & Payment Hub** *(draft)* | Third-party Open API under Circular 64/2024/TT-NHNN (OAuth2 + PKCE, mTLS, consent), cross-border payments with ISO 20022 pacs.008 / pacs.002 over Swift CBPR+ | Documentation only | [SCRUM-88](https://baohandao2303.atlassian.net/browse/SCRUM-88) |

### Highlights

**Customer app (`/app/`)**
- Consent per data scope, with re-consent when the terms change
- ID capture (front and back) with the real rear camera, photo quality check and OCR review
- NFC chip reading, with a manual-review fallback for phones without NFC
- Active liveness check with the front camera and timed challenges
- Results shown as a bank-style receipt: approved, under review (24-hour timeline) or rejected
- Phone OTP, KYC profile (occupation, purpose, FATCA, beneficial owner) and choice of account number
- Core Banking: "opening your account" state while CBS catches up, delayed opening after repeated CBS failures, existing customer (CIF) without a current account, old 9-digit ID linked through chip DG13, dormant account
- Digital banking setup: username and password, Smart OTP bound to one device
- Edge cases: unreadable document, resumed application, more information requested, existing customer, expired ID, ID reported lost, same ID in use on another phone, emulator or virtual camera, camera permission denied, NFC off, app interrupted during the face check, face not detected (3 tries then 24-hour lock), expired session
- Card limit screens (LIM-M1 → M3): available vs total limit, Smart Fallback, Temporary Limit Boost and Boost lock alerts

**Compliance back-office (`/compliance/`)**
- Review queue with SLA status (on track, due soon, breached), risk score, filters and search
- Case detail: OCR vs chip comparison, face-match scores, risk screening, device signals and case history
- Approve, reject (reason required) or request more information (at most twice; the SLA pauses meanwhile)
- Maker-checker for PEP, sanctions and high-risk cases; personal data is masked and every full view is logged
- Completed cases, SLA report and threshold settings that require a second approver

**Operations dashboards (`/reconciliation/`, `/credit-limit/`)**
- Business rules are enforced in the UI and labelled with their IDs, for example `RULE-REC-05` (no approving your own rule or GL entry), `RULE-REC-04` (entries over ₫50 million go to a checker) and `BR-LIM-02` (version conflict on concurrent limit updates)
- PANs are always masked

## Live demo

| Page | Local | Live |
|---|---|---|
| UI Kit & design docs | http://localhost:5179/ | [Open](https://handao2303.github.io/aegis-ekyc-ui/) |
| Customer app | http://localhost:5179/app/ | [Open](https://handao2303.github.io/aegis-ekyc-ui/app/) |
| Customer app – English | http://localhost:5179/app/?lang=en | [Open](https://handao2303.github.io/aegis-ekyc-ui/app/?lang=en) |
| Customer app – "under review" outcome | http://localhost:5179/app/?ketqua=refer | [Open](https://handao2303.github.io/aegis-ekyc-ui/app/?ketqua=refer) |
| Customer app – "rejected" outcome | http://localhost:5179/app/?ketqua=rejected | [Open](https://handao2303.github.io/aegis-ekyc-ui/app/?ketqua=rejected) |
| Customer app – My card (LIM-M1) | http://localhost:5179/app/?screen=cardHome | [Open](https://handao2303.github.io/aegis-ekyc-ui/app/?screen=cardHome) |
| Compliance back-office | http://localhost:5179/compliance/ | [Open](https://handao2303.github.io/aegis-ekyc-ui/compliance/) |
| Reconciliation | http://localhost:5179/reconciliation/ | [Open](https://handao2303.github.io/aegis-ekyc-ui/reconciliation/) |
| Credit limit | http://localhost:5179/credit-limit/ | [Open](https://handao2303.github.io/aegis-ekyc-ui/credit-limit/) |
| Account opening ops (Core Banking) | http://localhost:5179/account-opening/ | [Open](https://handao2303.github.io/aegis-ekyc-ui/account-opening/) |

The UI is bilingual (Vietnamese / English) with light and dark themes. Use the **VI | EN** switch in the header; the choice is remembered. A `?lang=` URL parameter takes priority, so shared links open in the intended language.

## Documentation

The [`docs/`](docs/README.md) folder holds 50 documents and 64 Mermaid diagrams, grouped by module and mirrored to Confluence. Every document follows the same template (ISO/IEC/IEEE 15289:2019 §7): a header block (document ID, version, status, author, reviewers, scope, reference standards) and a closing **Document control** section (references, version history, approvals).

| Area | Start here |
|---|---|
| Overview | [A01 Solution overview](docs/00-overview/A01-solution-overview.md) – system context, containers, end-to-end sequence, decision tree, screen maps |
| Standards | [Q01 Standards conformance](docs/00-overview/Q01-standards-conformance.md) – ISO/IEC/IEEE 29148, 29119-3, BABOK v3, C4, BPMN 2.0, UML 2.5, WCAG 2.2, ISO/IEC 29100 |
| Glossary | [G02 Glossary and abbreviations](docs/00-overview/G02-glossary.md) |
| Module 1 · eKYC | [API specification](docs/01-ekyc/1.6-api-data/A03-api-specification.md), [data dictionary](docs/01-ekyc/1.6-api-data/D01-data-dictionary.md), [iOS document scan](docs/01-ekyc/1.3-ui/A02-ios-document-scan.md) |
| Module 2 · Reconciliation | [Flow](docs/02-reconciliation/R01-reconciliation-flow.md), [requirements & RTM](docs/02-reconciliation/R02-requirements-gap-rtm.md), [UI spec](docs/02-reconciliation/R03-ui-spec.md), [test plan & cases](docs/02-reconciliation/R04-test-plan-cases.md) |
| Module 3 · Credit limit | [Authorization, Boost & fraud flow](docs/03-credit-limit/L01-credit-limit-flow.md) |
| Module 4 · Open API & Payment Hub | [H01 Context, architecture & flows](docs/04-open-api-payment-hub/H01-open-api-payment-hub-flow.md), [H02 Requirements & RTM](docs/04-open-api-payment-hub/H02-requirements-gap-rtm.md), [H03 API & ISO 20022 mapping](docs/04-open-api-payment-hub/H03-api-data-dictionary.md), [H04 NFR & KPI](docs/04-open-api-payment-hub/H04-nfr-kpi.md), [H05 Test plan, SIT & UAT](docs/04-open-api-payment-hub/H05-test-plan-cases.md), [H06 Compliance mapping](docs/04-open-api-payment-hub/H06-compliance-mapping.md) |

## Getting started

**Prerequisites:** Node.js 20 or later (the eKYC backend needs Node 23).

```bash
npm install
npm run dev        # http://localhost:5179
```

| Script | Description |
|---|---|
| `npm run dev` | Start the web app on port 5179 |
| `npm run build` | Static export into `out/` |
| `npm run start` | Serve `out/` locally |
| `npm run lint` | Type-check with `tsc --noEmit` |
| `npm run dev:all` | Start the web app, `ekyc-service` and `reconciliation-service` together |
| `npm run test:server` | Run the eKYC backend tests (89 tests) |
| `npm run test:rec` | Run the reconciliation-service tests (56 tests) |
| `npm run deploy` | Build with the GitHub Pages base path and publish to `gh-pages` |
| `npm run stack:up` | Run the full system in Docker (Postgres, both services, web, Cloudflare Tunnel) and print an https link for your phone |
| `npm run stack:url` / `stack:logs` / `stack:down` | Show the link and demo password, follow logs, stop (data is kept) |

## Running with the backend

The eKYC flow and the Compliance queue can run against a real backend, [`server/`](server/README.md) (Node 23, SQLite locally, Postgres in Docker). Module 2 has its own service, [`services/reconciliation`](services/reconciliation/README.md).

```bash
npm run dev:all    # ekyc-service on :8787, reconciliation-service, web on :5179
```

- The web app detects the backend automatically on `localhost` or a LAN IP. Use `?api=<url>` to point elsewhere or `?api=off` for the offline demo.
- **Customer app:** pick a test profile **TD-01 → TD-29** on the first screen. Without a backend the same profiles are simulated in the browser (`src/ekyc/demo.ts`), so every branch can be tried on the live demo. The outcome (STP, REFER, REJECTED, duplicate customer, expired ID…) comes from the backend.
- **Compliance:** switch user in the left menu (Officer, second Officer, Team lead, CS) to try maker-checker, two-person threshold changes and masked views.

## Running the full system with Docker

Postgres, `ekyc-service`, `reconciliation-service` and the web app run as containers behind a Caddy gateway, and a Cloudflare Tunnel gives an https link that works on any phone network. Requires Docker Desktop.

```bash
npm run stack:up   # first run builds the images and creates .env with random secrets
```

The command prints the phone link (`https://….trycloudflare.com/app/`), the demo login and the staff pages. Data stays in the `pgdata` volume across restarts. Both services pass their full test suites on SQLite and on Postgres, and CI runs both on every pull request. Details, backup and troubleshooting: [A04 Deployment runbook](docs/00-overview/A04-deployment-docker-cloudflare.md).

## Testing on iPhone

1. Open **https://handao2303.github.io/aegis-ekyc-ui/app/** in Safari.
2. Tap **Share → Add to Home Screen**.
3. Launch **Aegis** from the Home Screen. It runs full screen as a PWA, with safe-area padding for the Dynamic Island and home indicator. Safari asks for camera permission at the ID capture step.

On a local network, open `http://<Mac IP>:5179/app/`. The camera requires HTTPS, so over plain HTTP the capture screens fall back to sample images.

The native **Aegis Scan** app ([`ios/AegisScan`](ios/AegisScan/README.md)) reads the MRZ of a Vietnamese chip ID card (CCCD) or e-passport with the camera, then reads the chip over NFC. Build and install it with Xcode.

## Deployment

The site is hosted on GitHub Pages from the `gh-pages` branch:

```bash
npm run deploy
```

Every page is exported as static HTML that hydrates in the browser, so no server is required.

## Tech stack

| Choice | Reason |
|---|---|
| **Next.js 14 (App Router)** | File-based routes per product, per-page metadata, self-hosted Be Vietnam Pro via `next/font` (Vietnamese subset, no layout shift) and static export for GitHub Pages |
| **React 18 + TypeScript** | Same component model as the React Native / Expo mobile app; types such as `Outcome` and `ReasonCode` catch errors early |
| **Tailwind CSS 3.4** | Used only as a mapping layer to CSS tokens (`tailwind.config.js`), so re-theming means editing `tokens.css` only |
| **CSS custom properties** | One token source for web and React Native; light and dark themes switch through variables |
| **lucide-react** | Consistent, lightweight, tree-shakeable icons |
| **Node.js + SQLite / Postgres** | Backend services for eKYC and reconciliation: SQLite for local runs and fast tests, Postgres 16 in Docker; one SQL layer (`sqldb.ts`) for both |
| **Docker Compose + Caddy + Cloudflare Tunnel** | One command runs the whole system on a Mac with a gateway, demo password and an https link for phones |
| **SwiftUI** | Native iOS document scanning with camera MRZ and NFC chip reading |

## Project structure

```
├── src/
│   ├── app/                    Next.js routes: /, /app/, /compliance/, /reconciliation/, /credit-limit/
│   ├── views/                  Page shells (UiKit, CustomerApp, ComplianceApp)
│   ├── i18n.tsx                VI/EN provider and language switch
│   ├── styles/tokens.css       Semantic design tokens (light/dark)
│   ├── components/ui/          Shared UI components
│   ├── mobile/                 Customer app screens, camera, mobile shell
│   ├── ops/                    Reconciliation and Credit limit dashboards
│   ├── web/                    Compliance back-office
│   └── ds/                     Design system docs with a live WCAG contrast table
├── server/                     ekyc-service (Module 1 backend)
├── services/reconciliation/    reconciliation-service (Module 2 backend)
├── ios/AegisScan/              Native iOS document scanner
├── docs/                       Requirements, design and test documentation
├── tools/                      Diagram export, Confluence sync, document templating
└── public/                     Static assets and exported diagrams
```

## Design system

1. **Tokens are named by purpose**, for example `action-primary-subtle-text` and `status-warning-subtle-bg`.
2. **Hover and press use transparent overlays** (`.interactive`), so no extra colour is needed per state.
3. **WCAG 2.1 AA contrast** in both themes, checked live on the Design System page.
4. **Dark mode elevation** uses progressively lighter surfaces instead of shadows.
5. **Colour is never the only signal**: every status also has text and an icon.

The customer app uses its own "Aurora" skin (scoped by the `skin-aurora` class): white screens, large left-aligned titles, a purple-to-amber gradient and the Lexend typeface. Only token values change; components are shared with the navy Compliance back-office. The decorative `--grad-brand` gradient is never used behind text, while the darker `--grad-action` keeps white button labels at WCAG AA.

## Jira traceability

| Area | Tickets |
|---|---|
| Main mobile flow | SCRUM-17, 18, 19, 39, 46, 47 |
| Core Banking (C19) | SCRUM-101 → 105 |
| Phone OTP, KYC profile (C20) | SCRUM-106, 107 |
| Digital banking setup, rare edge cases (C21) | SCRUM-108, 109 · bug SCRUM-110 |
| Compliance queue and case detail | SCRUM-21, 48 |
| Existing customer, expired ID | SCRUM-73, 74 |
| Resume application | SCRUM-75 |
| Request more information | SCRUM-76 |
| Customer notifications, queue SLA | SCRUM-77, 78 |
| Maker-checker, audit of PII views | SCRUM-79 |
| Chip vs printed-photo match source | SCRUM-80 |
| Reconciliation | SCRUM-7, 22–26, 49, 50, 53 |
| Credit limit | SCRUM-8, 27–30, 51, 52, 54 |
| Open API & Payment Hub | SCRUM-88 (stories SCRUM-89 → 100) |
