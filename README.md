# d4t4.win — Data Broker Removal

Track opt-out progress and draft statutory deletion requests across **739 data brokers** in **13 categories** (`src/data/brokers.js`).

Access requires signing in via **Profile Hub** (`auth.aisecurity.win`) or Cloudflare Zero Trust. Broker catalogs, parent-network groupings, and universal opt-out portals are returned exclusively by authenticated `GET /api/brokers` responses and are not bundled into client JavaScript. Progress, notes, timestamps, custom brokers, profile details, and activity logs stay in user-scoped `localStorage` (`antigravity_dbr_state:<userId>`) and are cleared on sign-out, with encrypted, versioned cloud backups available through Profile Hub.

## Features
- Search and filter 739 brokers across 13 categories by name, data type, domain, status, risk, difficulty, method, and `Crucial` priority, with sorting and pagination (`48`/page)
- Parent-network grouping across 23 shared suppression portals with 1-click sibling status cascades
- Multi-select bulk status updates, configurable batch email drafts (`5`, `10`, or `20`), clipboard copy, `mailto:` launch, and RFC 5322 `.eml` draft download (`X-Unsent: 1`)
- Four legal templates (`CCPA/CPRA` 45-day, `GDPR Art. 17` 30-day, `US Multi-State` 45-day, and overdue `Escalation`) with optional `aliases` and `previousAddresses` fields
- Universal Opt-Outs & Freeze Hub covering 19 statutory, credit freeze, secondary bureau, and search/ad portals
- Per-broker request and completion timestamps, overdue follow-up alerts (`>30d` GDPR / `>45d` CCPA), and `90d+` re-check reminders
- Custom brokers CRUD (up to 50 `https:` entries), formula-safe CSV export, schema-validated JSON backup export/import (512 KB cap), and printable Compliance Audit Report
- Weighted Exposure Risk Score (`0–100`) and clickable per-category progress breakdown on Overview
- Profile Hub SSO (OIDC with PAR + PKCE S256), Cloudflare Zero Trust sign-in, and encrypted vault sync

## Local Development
Requires Node.js 24 LTS (see `.nvmrc`).

```bash
npm install
npm run dev
npm test
npm run audit:brokers
npm run build
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm test` | Run auth, API route, storage, filter, export, deadline, risk-score, sanitization, and broker schema tests (`tests/site.test.mjs`) |
| `npm run audit:brokers` | Run static broker dataset validation (pass `-- --live --out report.json` to probe opt-out URLs) |
| `npm run build` | Build the production bundle to `dist/` |
| `npm run deploy:cloudflare` | Build and deploy to the `databrokerremoval` Cloudflare Pages project |

## Vault Schema (`functions/_lib/site.js`)
Synced Profile Hub snapshots accept strictly validated, bounded optional fields:
- `progress` and `notes` (up to `1500` entries each)
- `timestamps` (`requestedAt` / `completedAt` ISO timestamps, up to `1500` entries)
- `universalOptOuts` (status map, up to `50` entries)
- `customBrokers` (`custom_`-prefixed IDs, `https:` URLs, up to `50` entries)
- `userInfo` (`fullName`, `email`, `phone`, `address`, `city`, `state`, optional `aliases` up to 200 chars, optional `previousAddresses` up to 400 chars)
- `activityLog` (up to `100` entries) and `preferences` (up to `50` entries)

## Deployment (Cloudflare Pages)
Push to `main` to trigger the connected Cloudflare Pages build (`databrokerremoval`):
- **Node.js version:** `24` (`.nvmrc`)
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Headers:** configured in `public/_headers` (HSTS preload, CSP with `upgrade-insecure-requests`, `Referrer-Policy: no-referrer`, `COOP`/`CORP: same-origin`, `Permissions-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`)

### Cloudflare Pages Bindings & Variables
| Name | Type | Value |
| --- | --- | --- |
| `AUTH_HUB` | Service binding | `login-profile-hub` (`AuthService` entrypoint) |
| `SESSION` | KV namespace | Dedicated session store (`d4t4-session`) |
| `AUTH_HUB_ISSUER` | Plain text | `https://auth.aisecurity.win` |
| `AUTH_HUB_SITE_SLUG` | Plain text | `d4t4` |
| `AUTH_HUB_CLIENT_ID` | Plain text | `site_d4t4` |
| `AUTH_HUB_CLIENT_SECRET` | Secret | OIDC client secret for `site_d4t4` |
| `SESSION_ENC_KEY` | Secret | 32-byte base64url AES-256-GCM key for encrypting KV sessions |

Pages Functions live under `functions/`:
- `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`
- `GET /api/auth/me`
- `GET /api/brokers` (requires authenticated session or Cloudflare Zero Trust; returns `brokers`, `categories`, `networks`, `universalOptOuts`)
- `GET / PUT /api/auth/config`, `POST /api/auth/config/restore`
- `ALL /api/*` (catch-all returning `404` JSON with `apiSecurityHeaders`)
