# ThumbMaster AI

Use Node.js 22 or newer and npm 11.9.0. The npm lockfile defines the installation.

```sh
npm ci
npm test
npm run lint
npm run build
```

Use `npm run dev` for local development and `npm start` for the production build. Development uses an in-process daily quota. Production and non-QA Previews reserve quota atomically in Upstash Redis before paid AI calls. A missing configuration or Redis failure returns 503 without starting a model request. Browser image measurements still run locally.

- `GEMINI_API_KEY` is a server-only credential for local model access.
- `SUPABASE_URL` and `SUPABASE_ANON_KEY` configure server-side verification of Supabase access tokens. Concept access requires the administrator-managed `app_metadata.thumbnail_concept_beta` flag. Client-editable metadata grants no access.
- `TRUST_PROXY_HOPS` applies only to Express deployments with an enforced proxy path. Configure `ALLOWED_ORIGIN` and `APP_URL` for explicitly permitted origins.

For non-QA Previews, configure `THUMBMASTER_QUOTA_REDIS_REST_URL` and `THUMBMASTER_QUOTA_REDIS_REST_TOKEN` from the same Preview Redis database as server-only Secrets. Both values are required. Production continues to use `UPSTASH_REDIS_KV_REST_API_URL` and `UPSTASH_REDIS_KV_REST_API_TOKEN`. Configure `RATE_LIMIT_IDENTITY_SALT` in both environments. Generate the salt with a cryptographically secure RNG (at least 32 random bytes) and keep it stable across instances that share a quota. Quotas reset at midnight UTC using Redis server time.

Set `AI_PROJECT_DAILY_MODEL_ATTEMPTS` to an owner-approved positive integer in each environment using shared Redis. There is no default. One unit reserves one Gemini attempt. The first attempt also consumes one identity request. Each fallback reserves another project unit before calling Gemini. Reservations are conservative and are not refunded on provider errors. Failed reservations block the pending call. Token usage varies: provision a provider-enforced allowance or billing control separately before launch.

Use a dedicated database per environment. The identity and project keys share a Redis hash slot. When upgrading from the previous key format, cut over at midnight UTC and drain the old deployment to avoid independent counters. `npm run test:redis` requires Redis 7+ and redis-cli on PATH and starts an isolated Unix-socket server.

### QA release checks

Keep Vercel Authentication enabled for `feature/thumbnail-qa-revision`. Only this branch on Vercel Preview runs without Redis or a configured project budget. It allows five model attempts per warm function instance, including retries, until UTC midnight or instance replacement. Instances and routes may run separately. This is not a global spending limit. Concept access still requires a verified invitation.

All other Previews and Production require shared Redis reservations. When the budget is missing or Redis is unavailable, eligible AI requests return 503. Exhaustion returns 429. The simulator, saved reports and local image measurements remain available. Production also requires an explicit `PRODUCTION_AI_ENABLED=true` before paid requests are allowed.

Keep QA changes on the feature branch until one synthetic thumbnail analysis succeeds on the branch Preview. Check that the analysis response contains the quota result and a `qaFindings` array. A successful health endpoint alone does not exercise Redis or Gemini. Verify the Production Redis resource separately before merging, then check the analysis flow once on the live domain. After a Git rollback, verify that the proposed release diff restores the intended changes relative to the current `main` tree.

### QA analysis protocol 7.1

The QA web client sends `Accept: application/x-ndjson, application/json` to the existing analysis endpoint. Only an image on the protected QA branch Preview can take the progressive path. Standard JSON requests retain the single-stage V6 contract, including on Production. To roll back the QA UI protocol, request only `application/json` before starting a new analysis. Never replay a failed analysis automatically. Clients cannot name models.

The first call asks for a natural-language critique. A completed review is sent as a newline-delimited checkpoint when organization begins. The next line is the final result. Always handle ordinary JSON too, including early errors and a one-attempt partial result. Each stage consumes one of five instance-local attempts. They share 25 seconds and there is no third call. The second stage receives the same image again. Missing references, unsupported edits or incomplete ratings can produce a partial report without an overall grade. A link verifies attribution to a source span, not whether the interpretation or box is correct.

### Offline quality comparison

Run `node --import tsx tests/benchmark.mjs` to print the scenario list and human review weights. See [the comparison protocol](tests/benchmark.md). The tool makes no network requests.
