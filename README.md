# d4t4.win — Data Broker Removal

Track opt-out progress and generate CCPA/GDPR deletion request emails across **679 data brokers** (`src/data/brokers.js`).

Access requires signing in via **Profile Hub** (`auth.aisecurity.win`) or Cloudflare Zero Trust. Once authenticated, progress, notes, profile details, and activity logs stay in your browser's `localStorage` by default, with encrypted, versioned cloud backups available through Profile Hub.

## Features
- Search and filter 679 data brokers by category, opt-out difficulty, and priority (`Crucial`)
- Track per-broker removal status (`Not Started`, `In Progress`, `Removed`) and private notes
- Generate single or batch (up to 5) CCPA/GDPR deletion email drafts with clipboard copy and `mailto:` launch
- Optional Profile Hub SSO (OIDC with PAR + PKCE S256) and Cloudflare Zero Trust sign-in
- Optional encrypted, versioned cloud vault backups and snapshot restore via `auth.aisecurity.win`

## Local Development
```bash
npm install
npm run dev
npm test
npm run build
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm test` | Run auth, CSRF, and vault sync tests (`node --test tests/hub_auth.test.mjs`) |
| `npm run build` | Build the production bundle to `dist/` |
| `npm run deploy:cloudflare` | Build and deploy to the `databrokerremoval` Cloudflare Pages project |

## Deployment (Cloudflare Pages)
Push to `main` to trigger the connected Cloudflare Pages build (`databrokerremoval`):
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Headers:** configured in `public/_headers` (SPA routing uses Cloudflare Pages' default fallback)

### Cloudflare Pages Bindings & Variables
| Name | Type | Value |
| --- | --- | --- |
| `AUTH_HUB` | Service binding | `login-profile-hub` (`AuthService` entrypoint) |
| `SESSION` | KV namespace | Dedicated session store (`d4t4-session`) |
| `AUTH_HUB_ISSUER` | Plain text | `https://auth.aisecurity.win` |
| `AUTH_HUB_SITE_SLUG` | Plain text | `d4t4` |
| `AUTH_HUB_CLIENT_ID` | Plain text | `site_d4t4` |
| `AUTH_HUB_CLIENT_SECRET` | Secret | OIDC client secret for `site_d4t4` |

Pages Functions live under `functions/`:
- `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`
- `GET /api/auth/me`
- `GET /api/brokers` (requires authenticated session or Cloudflare Zero Trust)
- `GET / PUT /api/auth/config`, `POST /api/auth/config/restore`
