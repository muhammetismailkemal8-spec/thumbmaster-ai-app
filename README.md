# ThumbMaster AI

Use Node.js 22 or newer and npm 11.9.0. The npm lockfile defines the installation.

```sh
npm ci
npm test
npm run lint
npm run build
```

Use `npm run dev` for local development and `npm start` for the production build. Development uses an in-process daily quota. Production and deployed Vercel environments return 503 before paid AI calls while a shared, atomic quota backend is unavailable. Browser image measurements still run locally.

- `GEMINI_API_KEY` is a server-only credential for local model access.
- `SUPABASE_URL` and `SUPABASE_ANON_KEY` configure server-side verification of Supabase access tokens. Concept access requires the administrator-managed `app_metadata.thumbnail_concept_beta` flag. Client-editable metadata grants no access.
- `TRUST_PROXY_HOPS` applies only to Express deployments with an enforced proxy path. Configure `ALLOWED_ORIGIN` and `APP_URL` for explicitly permitted origins.
