import type { createClient } from '@supabase/supabase-js';

// One SDK session store: persistence, token refresh and cross-tab sign-out belong to Supabase.
let client: ReturnType<typeof createClient> | undefined;
let loading: Promise<ReturnType<typeof createClient>> | undefined;
export function getBrowserSupabase() {
  if (client) return Promise.resolve(client);
  if (loading) return loading;
  loading = (async () => {
    const response = await fetch('/api/auth-config', { cache: 'no-store' });
    if (!response.ok) throw new Error('auth_unavailable');
    const config = await response.json();
    if (typeof config.url !== 'string' || typeof config.publishableKey !== 'string') throw new Error('auth_unavailable');
    const { createClient } = await import('@supabase/supabase-js');
    client = createClient(config.url, config.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    return client;
  })().finally(() => { loading = undefined; });
  return loading;
}
