import test from 'node:test';
import assert from 'node:assert/strict';
import { readAudits } from '../src/components/HistoryView.js';
import { createConceptClient } from '../src/auth/concept-client.js';
import type { SupabaseClient } from '@supabase/supabase-js';

test('invalid timestamps are isolated and legacy reports reopen with their own title, topic and image', () => {
  const report = { id: 'one', videoTitle: 'A', videoTopic: 'B', thumbnailUrl: 'local-image', analysis: { overallCtrScore: 0 } };
  const { skipped, audits } = readAudits(JSON.stringify([
    { ...report, id: 'bad', timestamp: { toString: null } },
    { ...report, id: 'bad2', timestamp: false },
    report, { id: 'two', videoTitle: 'C', videoTopic: 'D', concept: { conceptTitle: 'Saved concept' } }
  ]));
  assert.ok(skipped);
  assert.equal(audits.length, 2);
  assert.equal(audits[0].analysis?.videoTitle, 'A');
  assert.equal(audits[0].analysis?.videoTopic, 'B');
  assert.equal(audits[0].analysis?.uploadedImage, 'local-image');
  assert.equal(audits[0].analysis?.overallCtrScore, 0);
  assert.equal(audits[1].concept?.videoTitle, 'C');
  assert.equal(audits[1].concept?.videoTopic, 'D');
});

test('an SDK account change before its auth event cannot log out the new session or send the prior concept', async () => {
  let account = 'A';
  let signedOut = false;
  let calls = 0;
  let identity: string | null = null;
  const auth = {
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    async getSession() {
      return { data: { session: { user: { id: account }, access_token: 'synthetic', expires_at: Date.now()/1000 + 3600 } } };
    },
    async signOut() { signedOut = true; }
  } as unknown as SupabaseClient['auth'];
  const client = createConceptClient(auth, id => { identity = id; }, async () => { calls++; return Response.error(); });
  await client.ready;
  account = 'B';
  assert.equal(await client.generate({videoTitle:'Account A draft'}), null);
  assert.equal(identity, 'B');
  assert.equal(signedOut, false);
  assert.equal(calls, 0);
  client.dispose();
});

test('a retryable auth outage blocks a concept request without destroying the current session', async () => {
  let signedOut = false;
  let calls = 0;
  const auth = {
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    async getSession() {
      return { data: { session: { user: { id: 'A' }, access_token: 'synthetic', expires_at: 0 } } };
    },
    async refreshSession() { return { error: { status: 503 }, data: { session: null } }; },
    async signOut() { signedOut = true; }
  } as unknown as SupabaseClient['auth'];
  const client = createConceptClient(auth, () => {}, async () => { calls++; return Response.error(); });
  await client.ready;
  await assert.rejects(client.generate({}), {code: 'auth_unavailable'});
  assert.equal(signedOut, false);
  assert.equal(calls, 0);
  client.dispose();
});

test('analysis pending prevents form edits, file replacement and preset changes together', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { LanguageProvider } = await import('../src/context/LanguageContext.js');
  const { ThumbnailForm } = await import('../src/components/ThumbnailForm.js');
  const markup = (isLoading: boolean) => renderToStaticMarkup(createElement(LanguageProvider, {
    children: createElement(ThumbnailForm, { isLoading, onSubmit() {} }),
  }));
  const loading = markup(true);
  const idle = markup(false);
  for (const id of ['video-title', 'video-topic', 'video-context', 'video-category', 'target-audience', 'thumbnail-file']) {
    const tag = new RegExp('<[^>]+id="' + id + '"[^>]*>');
    assert.match(loading.match(tag)?.[0] ?? '', /disabled/);
    assert.doesNotMatch(idle.match(tag)?.[0] ?? '', /disabled/);
  }
  const presets = loading.split('<form')[0].match(/<button[^>]*>/g) ?? [];
  assert.ok(presets.length && presets.every(button => button.includes('disabled')));
});
