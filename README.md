# d4t4.win — Data Broker Removal

Track opt-out progress and draft statutory deletion requests across **739 data brokers** in **13 categories** (`src/data/brokers.js`).

Access requires signing in via **Profile Hub** (`auth.aisecurity.win`) or Cloudflare Zero Trust. Broker catalogs, parent-network groupings, universal opt-out portals, and server-side catalog health metadata (`src/data/catalogHealth.js`) are returned exclusively by authenticated `GET /api/brokers` responses and are not bundled into client JavaScript. Progress, notes, timestamps, custom brokers, profile details, and activity logs stay in user-scoped `localStorage` (`antigravity_dbr_state:<userId>`) and are cleared on sign-out, with encrypted, versioned cloud backups available through Profile Hub.

## Features
- Search and filter 739 brokers across 13 categories by name, data type, domain, status, risk, difficulty, method, and `Crucial` priority, with sorting and pagination (`48`/page)
- Parent-network grouping across 23 shared suppression portals with 1-click sibling status cascades
- Multi-select bulk status updates, configurable batch email drafts (`5`, `10`, or `20`), clipboard copy, `mailto:` launch, and RFC 5322 `.eml` draft download (`X-Unsent: 1`)
- Four legal templates (`CCPA/CPRA` 45-day, `GDPR Art. 17` 30-day, `US Multi-State` 45-day, and overdue `Escalation`) with optional `aliases` and `previousAddresses` fields
- Universal Opt-Outs & Freeze Hub covering 19 statutory, credit freeze, secondary bureau, and search/ad portals
- Per-broker request and completion timestamps, overdue follow-up alerts (`>30d` GDPR / `>45d` CCPA), and `90d+` re-check reminders
- Custom brokers CRUD (up to 50 `https:` entries), formula-safe CSV export, schema-validated JSON backup export/import (512 KB cap), and printable Compliance Audit Report
- Weighted Exposure Risk Score (`0–100`) and clickable per-category progress breakdown on Overview
- Profile Hub SSO (OIDC with PAR + PKCE S256), Cloudflare Zero Trust sign-in, encrypted vault sync, and `AUTH_HUB` RPC helpers (`getUserSites`, `sendSiteEmail`, `evaluateEmailDecision`, `listEmailDecisions`)
- Role-gated AiCRM workspace link (`https://aicrm.win/sites/d4t4`) and HMAC-signed bridge (`/api/crm/*`) for managed cleansing intake and progress snapshot sync
- Catalog health badges (`Live`, `WAF Live`, `Check Portal`, `MX OK`) populated from live SSRF-safe HTTP/TLS and MX audits
- Verified personal-data removal dispatch (2-click confirm, 2-step `prepare -> Profile Hub send -> finalize`), inbound reply verification drawer (`SPF`/`DKIM`/`DMARC`, redacted summary, SHA-256 hash), and 4 manual review actions

## Local Development
Requires Node.js 24 LTS (see `.nvmrc`).

```bash
npm install
npm run dev
npm test
npm --prefix workers/cleanser test
npm run audit:brokers
npm run cleanse:brokers
npm run build
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm test` | Run auth, API route, storage, filter, export, deadline, risk-score, sanitization, cleansing, CRM, and broker schema tests (`tests/site.test.mjs`) |
| `npm --prefix workers/cleanser test` | Run `d4t4-cleanser` state-machine, crypto, 2-step dispatch, inbound verifier, and daily alarm sweeper tests (`node:sqlite`) |
| `npm run audit:brokers` | Run static broker dataset validation (pass `-- --live --out report.json` to probe opt-out URLs) |
| `npm run cleanse:brokers` | Run SSRF-safe HTTP/TLS, redirect, soft-404, fuzzy duplicate, and MX cleansing audit (`src/utils/brokerCleanser.js`) |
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
| `PROFILE_HUB` | Service binding | `profilehub-win` (`ProfileHubService` entrypoint) |
| `AICRM` | Service binding | `aicrm-web` (HMAC-signed `/api/integrations/d4t4/events` bridge) |
| `CLEANSER` | Service binding | `d4t4-cleanser` (HMAC-signed `/internal/*` RPC bridge) |
| `SESSION` | KV namespace | Dedicated session store (`d4t4-session`) |
| `AUTH_HUB_ISSUER` | Plain text | `https://auth.aisecurity.win` |
| `PROFILE_HUB_URL` | Plain text | `https://profilehub.win` |
| `AUTH_HUB_SITE_SLUG` | Plain text | `d4t4` |
| `AUTH_HUB_CLIENT_ID` | Plain text | `site_d4t4` |
| `AUTH_HUB_CLIENT_SECRET` | Secret | OIDC client secret for `site_d4t4` (Pages-only; never shared with `d4t4-cleanser`) |
| `SESSION_ENC_KEY` | Secret | 32-byte base64url AES-256-GCM key for encrypting KV sessions |
| `D4T4_CRM_SHARED_SECRET` | Secret | Lockstep HMAC-SHA-256 secret shared with `aicrm-web` and `d4t4-cleanser` |
| `CLEANSER_INTERNAL_SECRET` | Secret | Lockstep HMAC-SHA-256 secret shared with `d4t4-cleanser` |

Pages Functions live under `functions/`:
- `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`
- `GET /api/auth/me`
- `GET /api/brokers` (requires authenticated session or Cloudflare Zero Trust; returns `brokers`, `categories`, `networks`, `universalOptOuts`, `catalogHealth`)
- `GET / PUT /api/auth/config`, `POST /api/auth/config/restore` (mirrors saved/restored snapshots directly to `profilehub.win`)
- `GET / PUT /api/profile/me`, `GET / PUT /api/profile/site` (authenticated `profilehub.win` RPC endpoints for user profile, per-site `d4t4` preferences, and admin site-profile sync)
- `GET /api/sites/access` (authenticated site memberships and staff-only AiCRM workspace link)
- `GET /api/crm/status`, `POST /api/crm/intake`, `POST /api/crm/sync` (CSRF-protected HMAC bridge to `aicrm.win`)
- `GET / POST /api/cleansing/runs`, `GET / POST /api/cleansing/receipts`, `GET /api/cleansing/health` (authenticated, CSRF-protected 2-step dispatch and verification receipt API)
- `ALL /api/*` (catch-all returning `404` JSON with `apiSecurityHeaders`)

## Cleansing & Verification Worker (`workers/cleanser/`)
The `d4t4-cleanser` Worker runs in `workers/cleanser/` using `cloudflare.config.ts` and `cf deploy` (no `wrangler.toml` at repository root):
- **Storage:** SQLite-backed Durable Object (`CleanserStore` on binding `STORE`) storing `cleansing_runs`, `broker_requests`, `verification_receipts`, `catalog_health`, and hash-chained non-PII `audit_events`
- **Evidence Archive:** R2 bucket `d4t4-evidence` (binding `EVIDENCE`) storing redacted verification receipt JSON with SHA-256 hashes
- **Outbound Dispatch:** Least-privilege 2-step flow (`prepare -> Profile Hub sendSiteEmail -> finalize`), keeping `AUTH_HUB_CLIENT_SECRET` solely on Pages; enforces `<= 10` items/batch, `30d` cooldown unless escalating, and lowercase-hex `removals+<token>@d4t4.win` subaddress reply tokens
- **Inbound Verification:** Cloudflare Email Routing rule `removals@d4t4.win -> d4t4-cleanser` parses replies with `PostalMime` (`<= 2 MB`), verifies trusted Cloudflare `Authentication-Results`, redacts PII/OTPs/tokens, runs deterministic + Workers AI (`AI` binding) verification, and gates `verified_removed` on `DMARC pass` + broker-domain match + `confidence >= 0.85`
- **Scheduling:** Daily `alarm()` inside `CleanserStore` handles SLA expiry escalations, `90d` re-check sweeps, and weekly Monday health summaries (zero Workers cron slots consumed)
- **Worker Secrets:** `CLEANSER_INTERNAL_SECRET`, `D4T4_CRM_SHARED_SECRET`, `REPLY_TOKEN_HMAC_KEY`
