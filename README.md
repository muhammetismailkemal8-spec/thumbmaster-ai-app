# ThumbMaster AI

Use Node.js 22 or newer and npm 11.9.0. The npm lockfile defines the installation.

```sh
npm ci
npm test
npm run lint
npm run build
```

Use `npm run dev` for local development and `npm start` for the production build. Development uses an in-process daily quota. Except for thumbnail analysis on the QA branch Preview, deployed Vercel environments and Production reserve quota atomically in Upstash Redis before paid AI calls. A missing configuration or Redis failure returns 503 without starting a model request. Browser image measurements still run locally.

- `GEMINI_API_KEY` is a server-only credential for local model access.
- `SUPABASE_URL` and `SUPABASE_ANON_KEY` configure server-side verification of Supabase access tokens. Concept access requires the administrator-managed `app_metadata.thumbnail_concept_beta` flag. Client-editable metadata grants no access.
- `TRUST_PROXY_HOPS` applies only to Express deployments with an enforced proxy path. Configure `ALLOWED_ORIGIN` and `APP_URL` for explicitly permitted origins.

In Vercel Preview, configure `THUMBMASTER_QUOTA_REDIS_REST_URL` and `THUMBMASTER_QUOTA_REDIS_REST_TOKEN` from the same Preview Redis database as server-only Secrets. Both values are required. Production continues to use `UPSTASH_REDIS_KV_REST_API_URL` and `UPSTASH_REDIS_KV_REST_API_TOKEN`. Configure `RATE_LIMIT_IDENTITY_SALT` in both environments. Generate the salt with a cryptographically secure RNG (at least 32 random bytes) and keep it stable across instances that share a quota. Quotas reset at midnight UTC using Redis server time.

### QA release checks

On the Vercel Preview of `feature/thumbnail-qa-revision`, analysis uses five reservations shared by all callers per warm function instance. The counter resets at midnight UTC or when the instance is replaced. Parallel instances have independent counters. Concept generation still requires Redis.

Keep QA changes on the feature branch until one synthetic thumbnail analysis succeeds on the branch Preview. Check that the analysis response contains the quota result and a `qaFindings` array. A successful health endpoint alone does not exercise Redis or Gemini. Verify the Production Redis resource separately before merging, then check the analysis flow once on the live domain. After a Git rollback, verify that the proposed release diff restores the intended changes relative to the current `main` tree.
