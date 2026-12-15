import express from 'express';
import path from 'path';
import helmet from 'helmet';
import authConfigHandler from './api/auth-config.js';
import {
  handleAnalyzeThumbnailRequest,
  handleGenerateThumbnailConceptRequest,
  handleCors,
  MAX_JSON_BYTES,
} from './api/_lib.js';

const app = express();
const PORT = 3000;

// Set only on deployments with a known and enforced proxy path.
const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (Number.isInteger(trustedProxyHops) && trustedProxyHops > 0) app.set('trust proxy', trustedProxyHops);

// ============================================================================
// 1. SECURITY HEADERS (Helmet)
// ============================================================================
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    frameguard: false,
  })
);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Apply the same CORS policy locally and in Vercel serverless functions.
app.use('/api/', (req, res, next) => {
  if (handleCors(req, res)) return;
  next();
});

app.use(express.json({ limit: MAX_JSON_BYTES, inflate: false }));

// ============================================================================
// 3. API ENDPOINTS (Shared with Vercel Serverless Handlers)
// ============================================================================
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', runtime: 'express-container' });
});

app.get('/api/auth-config', (req, res) => authConfigHandler(req as any, res as any));

// Mode A: Analyze existing thumbnail
app.post('/api/analyze-thumbnail', async (req, res) => {
  await handleAnalyzeThumbnailRequest(req, res);
});

// Mode B: Generate thumbnail concept blueprint
app.post('/api/generate-thumbnail-concept', async (req, res) => {
  await handleGenerateThumbnailConceptRequest(req, res);
});

app.post('/api/generate-thumbnail', async (req, res) => {
  await handleGenerateThumbnailConceptRequest(req, res);
});

// Fallback 404 for unhandled API routes
app.all(/^\/api(?:\/.*)?$/, (_req, res) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found',
  });
});

// ============================================================================
// 4. GLOBAL ERROR HANDLER
// ============================================================================
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return _next(new Error('Request failed after headers were sent.'));

  const status = err?.status === 415 ? 415 : err?.status === 413 ? 413 : err?.status === 400 ? 400 : 500;
  if (status === 500) console.error('Unhandled server request error.');
  const messages = {
    400: 'Invalid JSON body in request.',
    413: 'Request payload too large.',
    415: 'Unsupported request encoding or media type.',
    500: 'Internal Server Error. Please try again later.',
  };
  return res.status(status).json({ success: false, error: messages[status] });
});

// ============================================================================
// 5. VITE & STATIC SPA SERVING
// ============================================================================
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
