import type { FunctionRequest, FunctionResponse } from './_http-types.js';
import { handleCors } from './_lib.js';

// Supabase public client configuration, never a service-role/secret credential.
export function publicAuthConfig(env: Record<string, string | undefined>) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_ANON_KEY;
  try {
    const parsed = new URL(url || '');
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !key) return null;
    const publishable = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
    const parts = key.split('.');
    const anon = parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url').toString()).role === 'anon';
    if (!publishable && !anon) return null;
    return { url, publishableKey: key };
  } catch { return null; }
}

export default function handler(req: FunctionRequest, res: FunctionResponse) {
  if (handleCors(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  const config = publicAuthConfig(process.env);
  if (!config) return res.status(503).json({ success: false, code: 'auth_unavailable' });
  return res.status(200).json(config);
}
