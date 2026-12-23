import { belongsTo } from '../utils/local-history';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AnalysisResult, ConceptResult, SavedAudit } from '../types';

type ConceptPayload = Pick<AnalysisResult, 'videoTitle' | 'videoTopic' | 'videoContext' | 'category' | 'targetAudience'>;
function transientAuthError(error: { status?: number; name?: string } | null) {
  return error?.name === 'AuthRetryableFetchError' || error?.status === 429 || (error?.status ?? 0) >= 500;
}

export type ConceptErrorCode = 'sign_in_required' | 'session_expired' | 'beta_required' | 'auth_unavailable' |
  'quota_exceeded' | 'budget_unavailable' | 'ai_disabled' | 'model_error' | 'invalid_input' | 'request_failed';
export class ConceptRequestError extends Error {
  constructor(readonly code: ConceptErrorCode) { super(code); }
}
export function visibleAudits(audits: SavedAudit[], userId: string | null) {
  return audits.filter(audit => belongsTo(audit,userId));
}

export function createConceptClient(
  auth: SupabaseClient['auth'],
  onIdentity: (id: string | null) => void,
  request: typeof fetch = fetch,
) {
  let userId: string | null = null;
  let epoch = 0;
  let disposed = false;
  let pending: Promise<{ data: ConceptResult; ownerUserId: string } | null> | null = null;
  let abort: AbortController | null = null;
  function identity(next: string | null) {
    if (next === userId) return;
    userId = next;
    epoch++;
    pending = null;
    abort?.abort();
    if (!disposed) onIdentity(next);
  }
  const { data: { subscription } } = auth.onAuthStateChange((_event, session) => identity(session?.user.id ?? null));
  const initialEpoch = epoch;
  const ready = auth.getSession().then(({ data, error }) => {
    if (disposed || epoch !== initialEpoch) return;
    if (error) throw new ConceptRequestError('auth_unavailable');
    identity(data.session?.user.id ?? null);
  }).catch(() => { throw new ConceptRequestError('auth_unavailable'); });
  // The UI awaits readiness; avoid an unhandled rejection during unmount.
  void ready.catch(() => {});

  async function expired(): Promise<never> {
    identity(null);
    // Let the SDK own credential cleanup. No token storage or custom refresh mechanism.
    await auth.signOut({ scope: 'local' }).catch(() => {});
    throw new ConceptRequestError('session_expired');
  }
  async function run(payload: ConceptPayload) {
    // Capture the account at the click, before yielding to any queued auth change.
    const initialEpoch = epoch;
    await ready;
    if (disposed || initialEpoch !== epoch) return null;
    const { data, error } = await auth.getSession().catch(() => { throw new ConceptRequestError('auth_unavailable'); });
    if (!disposed && !userId && initialEpoch !== epoch && error) throw new ConceptRequestError('session_expired');
    if (disposed || initialEpoch !== epoch) return null;
    if (transientAuthError(error)) throw new ConceptRequestError('auth_unavailable');
    if (error) return expired();
    let session = data.session;
    if (!session && userId) return expired();
    if (!session) throw new ConceptRequestError('sign_in_required');
    // Another tab can replace the SDK session before the broadcast event arrives.
    // Drop the old click without refreshing or signing out the incoming account.
    if (session.user.id !== userId) { identity(session.user.id); return null; }
    if (!session.expires_at || session.expires_at * 1000 <= Date.now() + 30_000) {
      const refreshed = await auth.refreshSession().catch(() => null);
      if (!disposed && !userId && initialEpoch !== epoch && (!refreshed || refreshed.error)) throw new ConceptRequestError('session_expired');
      if (disposed || initialEpoch !== epoch) return null;
      if (!refreshed || transientAuthError(refreshed.error)) throw new ConceptRequestError('auth_unavailable');
      if (refreshed.error || !refreshed.data.session) return expired();
      session = refreshed.data.session;
      if (session.user.id !== userId) { identity(session.user.id); return null; }
    }
    if (!session.access_token || !session.expires_at || session.expires_at * 1000 <= Date.now()) return expired();
    const ownerUserId = session.user.id;
    const generation = epoch;
    const controller = new AbortController();
    abort = controller;
    const deadline = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await request('/api/generate-thumbnail-concept', {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
      });
      if (disposed || generation !== epoch) return null;
      let body: any;
      try { body = await response.json(); } catch { throw new ConceptRequestError('request_failed'); }
      if (disposed || generation !== epoch) return null;
      if (response.status === 401) return expired();
      if (response.status === 403) throw new ConceptRequestError('beta_required');
      if (response.status === 429) throw new ConceptRequestError('quota_exceeded');
      if (response.status === 503 && body?.code === 'ai_disabled') throw new ConceptRequestError('ai_disabled');
      if (response.status === 503) throw new ConceptRequestError(body?.code === 'auth_unavailable' || body?.error === 'Authentication service unavailable.' ? 'auth_unavailable' : 'budget_unavailable');
      if (response.status === 400 || response.status === 413 || response.status === 415) throw new ConceptRequestError('invalid_input');
      if (!response.ok) throw new ConceptRequestError('model_error');
      if (!body?.success || !body.data || typeof body.data !== 'object' || typeof body.data.conceptTitle !== 'string' || !body.data.conceptTitle.trim()) throw new ConceptRequestError('model_error');
      return { data: body.data as ConceptResult, ownerUserId };
    } catch (error) {
      if (disposed || generation !== epoch) return null;
      if (error instanceof ConceptRequestError) throw error;
      throw new ConceptRequestError('request_failed');
    } finally {
      clearTimeout(deadline);
      if (abort === controller) abort = null;
    }
  }
  return {
    ready,
    generate(payload: ConceptPayload) {
      // Synchronous lock covers token refresh and the HTTP request, including same-tick clicks.
      if (pending) return Promise.resolve(null);
      const operation = run(payload).finally(() => {
        if (pending === operation) pending = null;
      });
      pending = operation;
      return operation;
    },
    async signOut() {
      identity(null);
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw new ConceptRequestError('auth_unavailable');
    },
    dispose() { disposed = true; epoch++; abort?.abort(); subscription.unsubscribe(); },
  };
}
