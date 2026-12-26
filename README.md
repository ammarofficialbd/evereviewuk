# EveryView — NestJS Backend + Next.js Frontend

EveryView is organized as a **Next.js frontend** + **NestJS Microservices-Inspired Monolith backend** with an **Admin-only Business Intelligence & Scraping Engine**.

## Workspace Layout

```
evereview/
├── frontend/               # Next.js 15 App Router frontend (port 3000)
│   ├── app/
│   │   ├── submit-business/    # Community Business Submission Portal (NestJS API)
│   │   ├── admin/intelligence/ # Admin-only Intelligence & Verification Dashboard
│   │   └── ...                 # Existing directory, reviews, map, and ads pages
│   ├── components/
│   └── lib/backend-api.ts  # Typed NestJS REST API client
│
├── backend/                # NestJS 11 Microservices-Inspired Monolith (port 3001)
│   ├── prisma/
│   │   ├── schema.prisma   # MySQL schema (20 models)
│   │   └── seed.ts         # Roles, Super Admin & default settings seed
│   └── src/
│       ├── app/            # AppModule, bootstrap, /api/v1/health
│       ├── config/         # Environment & Joi validation
│       ├── modules/
│       │   ├── identity/       # JWT Auth, Refresh tokens, Users, Roles
│       │   ├── business/       # Public & Admin business profiles
│       │   ├── submissions/    # User submissions & Admin approval workflow
│       │   ├── intelligence/   # Scan orchestration, entity matching, source tracking
│       │   ├── scraping/       # URL resolver, Places API, Cheerio/Playwright crawler, extractors
│       │   ├── verification/   # Field-level verification & conflict detection
│       │   ├── reviews/        # Reviews & sentiment summary
│       │   ├── administration/ # Dashboard metrics, audit logs, geocoding, settings
│       │   └── notifications/  # Domain event listeners
│       ├── infrastructure/ # Prisma, InProcessQueuePort, Playwright browser, Places API, Pino
│       └── shared/         # Guards, decorators, contracts, domain events, SSRF utilities
│
└── package.json            # Root convenience scripts
```

## Quick Start

### 1. Backend Setup (`backend/`)
1. For a new installation only, copy the template. Keep any existing .env. Fill in local database credentials, two independent random JWT secrets and SEED_ADMIN_EMAIL, SEED_ADMIN_NAME and SEED_ADMIN_PASSWORD. Running the seed resets the configured account password and grants SUPER_ADMIN.
   ```bash
   cp backend/.env.example backend/.env
   ```
2. Start MySQL (either local MySQL 8 or via Docker):
   ```bash
   docker compose -f backend/docker-compose.yml up -d
   ```
3. Generate Prisma client, push/migrate schema, and seed the Admin user:
   ```bash
   npm run prisma:generate
   npm --prefix backend run prisma:push
   npm run prisma:seed
   ```
4. Start the NestJS backend (`http://localhost:3001/api/v1`, Swagger at `http://localhost:3001/api/docs`):
   ```bash
   npm run dev:backend
   ```

### 2. Frontend Setup (`frontend/`)
1. Copy environment variables (optional; Next.js proxies `/api/v1/*` to `http://localhost:3001/api/v1` by default):
   ```bash
   cp frontend/.env.example frontend/.env.local
   ```
2. Start Next.js (`http://localhost:3000`):
   ```bash
   npm run dev:frontend
   ```

### 3. Key Routes
- **User Business Submission Portal**: `http://localhost:3000/submit-business`
- **Admin Collection Dashboard**: `http://localhost:3000/admin/intelligence`
- **NestJS Swagger API Docs**: `http://localhost:3001/api/docs`
- **NestJS Health Check**: `http://localhost:3001/api/v1/health`

## Local collection workflow

Start the Nest and Next development servers in separate terminals. Open /admin/intelligence and sign in with the seeded backend account. Firebase sign-in does not grant collection access. Only ADMIN and SUPER_ADMIN may list or change jobs. The API is under /api/v1/admin/collections. The former public scan creation, retry and Maps import endpoints are retired.

- Official websites accepts up to 60 administrator-authorized domains or website URLs. Entries from the admin panel, Maps and search results start at the HTTPS homepage of each host. The worker retains the subdomain, checks robots.txt, follows same-site redirects and prioritizes relevant links discovered on the site. Paths and campaign parameters from pasted URLs are ignored. Image, social profile and evidence URLs retain their paths. Confirm permission before starting.
- Licensed local catalog searches COLLECTION_CATALOG, a server-side JSON array of permitted records. Use an independent evidence URL and set missing values to null. A row may include a placeId to associate it with a Places result. Example format with fictional data follows.

```json
[{"url":"https://example.org/listing","record":{"name":"Example Tea","category":"Cafe","country":"BD","city":"Dhaka","website":"https://example.org","address":null,"primaryEmail":null,"primaryPhone":null}}]
```

- Google Maps via Chromium is the default in the admin panel. It needs no API key. Use only where you have permission to collect and store the selected data. The local worker opens an isolated Chromium session, uses the visible results list and stages up to the selected limit (60 maximum). A partial list is possible. Each listing is processed in sequence. The crawler checks linked pages recursively, prioritizing contact, support, company, team, service and product pages. Sparse sites get a separate, isolated Chromium context with restricted same-origin script and JSON requests. Third-party apps or login-only data may remain unavailable. Consent, challenges or unavailable listings can stop the job. It does not sign in to Google or solve challenges. Review collection is off by default.
- **Include Google reviews** is only for administrators with explicit rights to collect, store and republish the reviews. Public visibility is insufficient. Check [Google Maps terms](https://www.google.com/help/terms_maps/) before enabling it. New Chromium collections skip Maps listings already queued or saved, including when review collection is enabled. Each new business stages up to 20 (default) or 40 accessible written reviews per business. Select permitted reviews for the exact location before approving or linking. Unselected staged rows are discarded on approval, denial or cancellation. Re-importing an approved review updates its text and rating. A review disappearing from the source does not automatically remove its saved copy. The public business page displays approved Google reviews in pages of 40 separately from the community score. No review date is inferred from relative timestamps.
- For an existing published listing, open **Collection ? Collect reviews only for an existing business**. Search by name, city or domain, verify the full Google Maps place link, and choose 20 or 40. An unfinished review job reopens automatically. The worker checks accessible review cards, skips saved IDs and previously decided review-only batches, and stops at the batch size, end of accessible results, request budget or scroll limit. Later runs rescan the visible list. Select and approve only the new reviews you want. A review-only approval never edits business details or replaces a saved review. Dismissing a batch skips those IDs on future runs. Cancelling discards the staged batch without marking it as reviewed.
- Install Chrome or run npx playwright install chromium in backend. Set COLLECTION_HEADLESS=true to hide the browser. A failed empty Places job can be converted with Retry with Chromium. The older Places API backend path remains available for existing API clients only.
- Review data including result names, links and visible details is stored locally in CollectionJob.queue. Ratings remain reference fields. Business hours are editable. Verify editable fields independently before approving. Page requests, robots checks, discovery navigations, scroll batches and permitted dynamic requests count against request limits.
- The Chromium worker spaces Maps actions by at least two seconds. Temporary navigation errors and server failures use up to three automatic retries with increasing delays. A Maps rate limit pauses other Maps jobs, respecting longer Retry-After values. Admin Collection shows the scheduled retry time. Consent, verification and access denials require manual review. Review batches are checkpointed in the job queue as new reviews arrive. Pause or retry keeps staged reviews, while cancel discards them. Run one collection worker per database.
- Each local job checkpoints after each business and continues automatically. Finished batches appear in Admin Intelligence > Approval List. Select any pending record to edit it. Save publishes a new listing or links to an existing match without overwriting it. Deny creates no listing. Photos are URL references and public staff names and roles require verification. Missing values and site restrictions require manual review.
- COLLECTION_DAILY_LIMIT and COLLECTION_JOB_LIMIT default to 600 requests per UTC day and 500 per job. Both include website and robots requests. The shared daily counter resets at midnight UTC. Jobs that reach the daily limit wait for the next day and resume while the backend is running. Review completed businesses now opens previously collected rows before the reset. The per-job cap is separate and does not reset at midnight. These are request counts, not billing amounts.
- Existing Firestore features are separate. The public directory also loads up to 300 local published businesses through the Nest API. No collected records are mirrored to Firestore.
- After building the backend, run node collection-smoke.cjs from backend with local MySQL running. The test runs in a rolled-back transaction. No real provider calls are needed.

### Checking incomplete listings

Use **Recheck this business** or **Recheck pending businesses** in Collection. Only pending entries are eligible. The worker retains existing fields, adds newly found contacts and keeps each business pending for verification. Unsaved form changes do not survive a refresh. A new official URL may be supplied with Collect. The Source history panel distinguishes checked pages, inaccessible sources and truncated crawls.

The default is 40 website pages per business. Set COLLECTION_MAX_PAGES to a value between 1 and 100 in backend/.env to adjust the page budget. Site permissions, availability, daily and per-job budgets still apply. Collection does not guarantee that every link was accessible. When Maps has no website, the worker may use public Google Search results as leads. A candidate must match the business identity and either the phone or the address and postcode. Restricted searches require an independent URL.

The worker looks for public business contacts in structured markup, visible text and links. Secondary contacts are editable, one per line. Check branch-specific and corporate contacts against their source links before saving. New listings keep primary values in Business and all approved contact values in BusinessContact. Linking an existing business preserves the existing listing.
