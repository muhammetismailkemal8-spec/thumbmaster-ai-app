import test from 'node:test';
import assert from 'node:assert/strict';
import { GoogleGenAI } from '@google/genai';
import { critiqueRequest, readCritique } from '../api/_critique.js';

const image = {
  mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bX0AAAAASUVORK5CYII=',
};
const context = {
  videoTitle: '7 Tools',
  videoTopic: 'Compare tools',
  videoContext: '',
  category: '',
  targetAudience: '',
};
const critique =
  'The laptop stands out.\n\nReduce the red glow around the laptop to separate its edge.\nKeep the bold white title.';
function answer(text: string, finishReason = 'STOP') {
  return Response.json({ candidates: [{ finishReason, content: { role: 'model', parts: [{ text }] } }] });
}
test('first SDK request carries image and prose only, with a separate image-only benchmark', async (t) => {
  const ai = new GoogleGenAI({ apiKey: 'fixture', httpOptions: { retryOptions: { attempts: 1 } } });
  const sent: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    sent.push(JSON.parse(opts.body));
    return answer(critique);
  });
  for (const blind of [false, true]) {
    const response = await ai.models.generateContent(
      critiqueRequest({ image, context, language: 'English' }, AbortSignal.timeout(1500), blind),
    );
    const result = readCritique(response.text!);
    assert.equal(result.creativeCritique, critique);
    assert.deepEqual(
      result.critiqueSegments.map((s) => critique.slice(s.start, s.end)),
      critique.split(/\n+/),
    );
  }
  assert.equal(sent.length, 2);
  for (const request of sent) {
    assert.deepEqual(request.generationConfig, { maxOutputTokens: 12288 });
    assert.deepEqual(request.contents[0].parts[0].inlineData, image);
    assert.doesNotMatch(
      JSON.stringify(request),
      /application\/json|box_2d|visualAssessments|evidenceIds|0–100|responseSchema/i,
    );
  }
  assert.match(JSON.stringify(sent[0]), /7 Tools/);
  assert.doesNotMatch(JSON.stringify(sent[1]), /7 Tools|Compare tools/);
});
test('empty or machine formatted critique is not a finished report', () => {
  for (const text of ['  ', '{}', '{"score":95}', 'null', '\x00bad']) assert.throws(() => readCritique(text));
});

import { runTwoStage } from '../api/_two-stage.js';
function session() {
  return {
    signal: AbortSignal.timeout(3000),
    reserveSecond: async () => true,
    requestId: 'fixture',
    onCritique: () => {},
  };
}
const input = { image, context, language: 'English' as const };
const sdk = () => new GoogleGenAI({ apiKey: 'fixture', httpOptions: { retryOptions: { attempts: 1 } } });
test('structure waits for completed prose and another reservation, preserving image and source offsets', async (t) => {
  const sequence: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (!sequence.length) {
      sequence.push('A');
      return answer(critique);
    }
    sequence.push('B');
    const parts = body.contents[0].parts;
    assert.deepEqual(parts[0].inlineData, image);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.ok(body.generationConfig.responseSchema.properties.sourceLinks);
    assert.equal(
      JSON.parse(parts[1].text)
        .segments.map((s) => s.text)
        .join(''),
      critique,
    );
    return answer('{"sourceLinks":[]}');
  });
  const result = await runTwoStage(sdk(), input, {
    ...session(),
    reserveSecond: async () => {
      sequence.push('reserve');
      return true;
    },
    onCritique: () => sequence.push('ready'),
  });
  assert.deepEqual(result.raw, { sourceLinks: [] });
  assert.deepEqual(sequence, ['A', 'reserve', 'ready', 'B']);
});
for (const stage of ['critique', 'structure']) {
  for (const code of [
    400,
    401,
    403,
    429,
    500,
    502,
    503,
    504,
    'MAX_TOKENS',
    'SAFETY',
    'empty',
    'invalid',
    'network',
    'timeout',
  ]) {
    test(stage + ' ' + code + ' has no hidden retry or fabricated completion', async (t) => {
      let calls = 0;
      const logs: string[] = [];
      t.mock.method(console, 'info', (s) => logs.push(s));
      t.mock.method(globalThis, 'fetch', async () => {
        if (++calls === 1 && stage === 'structure') return answer(critique);
        if (typeof code === 'number')
          return Response.json({ error: { message: 'PRIVATE_TEST' } }, { status: code });
        if (code === 'network') throw new TypeError('fetch failed');
        if (code === 'timeout') throw new DOMException('PRIVATE_TEST', 'TimeoutError');
        if (code === 'empty') return answer('');
        if (code === 'invalid') return answer(stage === 'structure' ? 'PRIVATE_TEST' : '{}');
        return answer('PRIVATE_TEST', code);
      });
      const run = runTwoStage(sdk(), input, session());
      if (stage === 'critique') await assert.rejects(run);
      else {
        const result = await run;
        assert.equal(result.critique.creativeCritique, critique);
        assert.ok(result.reason);
        assert.equal(result.raw, undefined);
      }
      assert.equal(calls, stage === 'critique' ? 1 : 2);
      assert.doesNotMatch(logs.join(''), /PRIVATE_TEST|laptop|Compare tools|iVBOR/);
    });
  }
}
test('no second quota keeps first critique and cancellation blocks late response', async (t) => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 2) controller.abort();
    return answer(critique);
  });
  assert.equal(
    (await runTwoStage(sdk(), input, { ...session(), reserveSecond: async () => false })).reason,
    'preview_limit',
  );
  await assert.rejects(runTwoStage(sdk(), input, { ...session(), signal: controller.signal }));
  assert.equal(calls, 2);
});

import handler from '../api/analyze-thumbnail.js';
import { rateLimitStore } from '../api/_lib.js';
import { VISUAL_KEYS } from '../src/types.js';
import { resolveCritique } from '../api/_review-links.js';
function structure() {
  return {
    structuredExtraction: { visibleObjects: ['laptop'], ocrText: ['5 TOOLS'], confidenceLevel: 'high' },
    visualAssessments: VISUAL_KEYS.map((category) => ({
      category,
      confidence: 'high',
      status: 'evaluated',
      score: 81,
      explanation: category + ' is supported by contrast',
      evidenceIds: [category === 'readability' ? 't0' : 'o0'],
    })),
    curiosity: 77,
    curiosityReason: 'The unusual glow invites a closer look',
    curiosityEvidenceId: 'o0',
    contradictions: [],
    visualRegions: [{ category: 'attention', evidenceId: 'o0', box_2d: [350, 70, 680, 480] }],
    sourceLinks: critique.split(/\n+/).map((quote, i) => ({
      quote,
      sourceId: 'c' + i,
      category: i === 2 ? 'readability' : 'attention',
      evidenceId: i === 2 ? 't0' : 'o0',
      intent: i === 1 ? 'improve' : 'strength',
      benefit: 'Separate the edge',
      verification: 'Compare at phone size',
    })),
  };
}
async function submit(videoTitle = '5 Tools') {
  const chunks: string[] = [];
  const res = {
    statusCode: 200,
    setHeader() {},
    status(n: number) {
      this.statusCode = n;
      return this;
    },
    write(v: string) {
      chunks.push(v);
    },
    json(v: unknown) {
      chunks.push(JSON.stringify(v));
    },
    end(v: string) {
      chunks.push(v);
    },
  };
  await handler(
    {
      headers: { accept: 'application/x-ndjson, application/json' },
      method: 'POST',
      body: {
        ...context,
        videoTitle,
        imageBase64: 'data:image/png;base64,' + image.data,
        model: 'untrusted',
      },
    } as never,
    res as never,
  );
  return { code: res.statusCode, events: chunks.map((s) => JSON.parse(s)) };
}
function setup(t: import('node:test').TestContext) {
  const original = { ...process.env };
  Object.assign(process.env, {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'feature/thumbnail-qa-revision',
    GEMINI_API_KEY: 'local-synthetic',
  });
  t.after(() => {
    process.env = original;
  });
  rateLimitStore.set('qa:model-attempts', { count: 0, resetTime: Date.now() + 60000 });
}
test('real progressive route validates the second response without losing the original or inventing locations', async (t) => {
  setup(t);
  let calls = 0;
  const raw = structure();
  raw.visualRegions[0].box_2d = [600, 800, 50, 900];
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(String(url), /gemini-3.1-flash-lite/);
    return answer(++calls % 2 ? critique : JSON.stringify(raw));
  });
  const { events } = await submit();
  assert.equal(calls, 2);
  assert.equal(events[0].stage, 'structure');
  const result = events[1].data;
  assert.equal(result.creativeCritique, critique);
  assert.equal(result.analysisCompletion, 'complete');
  assert.equal(result.overallAssessmentScore, 80);
  assert.equal(result.locatedCategories, 0);
  assert.equal(result.qaFindings[0].recommendedAction, raw.sourceLinks[1].quote);
  assert.equal(result.qaFindings[0].sourceId, 'c1');
  raw.visualAssessments.pop();
  raw.sourceLinks[1].quote = 'Increase the glow.';
  const partial = (await submit()).events[1].data;
  assert.equal(partial.analysisCompletion, 'partial');
  assert.equal(partial.ctrGrade, undefined);
  assert.equal(partial.overallCtrScore, undefined);
  assert.equal(partial.creativeCritique, critique);
  assert.equal(partial.qaFindings.length, 0);
  const last = (await submit()).events[0];
  assert.equal(last.data.partialReason, 'preview_limit');
  assert.equal(last.quota.remaining, 0);
  assert.equal((await submit()).code, 429);
  assert.equal(calls, 5);
});
test('concurrent requests cannot exceed shared instance budget', async (t) => {
  setup(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return answer(critique);
  });
  const results = await Promise.all(Array.from({ length: 7 }, submit));
  assert.equal(calls, 5);
  assert.equal(results.filter((r) => r.code === 429).length, 2);
});
test('grounded Turkish and numeric edits, alternate directions and incomplete or changed extractions', () => {
  const edits = ['Laptopu %15 büyüt.', 'Laptopu sola kaydır.', 'Laptopu sağa kaydır.'];
  const source = readCritique(edits.join('\n'));
  const links = edits.map((quote, i) => ({ ...structure().sourceLinks[1], sourceId: 'c' + i, quote }));
  const check = (rows: unknown[]) =>
    resolveCritique(
      source,
      rows,
      [
        {
          category: 'attention',
          confidence: 'high',
          status: 'evaluated',
          explanation: 'Kenar loş.',
          evidenceIds: ['o0'],
          evidence: 'Laptop',
          regions: [],
        },
      ],
      new Map([['o0', { label: 'Laptop', id: 'o0', kind: 'object', confidence: 'high' }]]),
      [],
      false,
    );
  assert.equal(check(links).metrics.revisions, 3);
  assert.equal(check(links).extras.length, 1);
  assert.equal(check(links.slice(0, 1)).incomplete, true);
  for (const candidate of [
    { quote: 'Improve it.' },
    { quote: 'Laptopu küçült.' },
    { sourceId: 'c2' },
    { sourceId: 'c44' },
    { evidenceId: 'o7' },
  ]) {
    const result = check([{ ...links[0], ...candidate }]);
    assert.equal(result.metrics.revisions, 0);
    assert.ok(result.incomplete);
  }
});

test('objective low score cannot be published as a strength, malformed required comparisons prevent completion', async (t) => {
  setup(t);
  const raw = structure();
  raw.visualAssessments[0].score = 0;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => answer(++calls % 2 ? critique : JSON.stringify(raw)));
  const first = (await submit()).events[1].data;
  assert.equal(first.visualImpact, 0);
  assert.equal(first.analysisCompletion, 'partial');
  assert.notEqual(first.visualAssessments[0].intent, 'strength');
  raw.visualAssessments[0].score = 90;
  raw.contradictions.push({});
  const second = (await submit()).events[1].data;
  assert.equal(second.analysisCompletion, 'partial');
  assert.equal(second.overallCtrScore, undefined);
});
test('explicit same-unit counts survive an omitted model conflict, incidental digits do not', async (t) => {
  setup(t);
  let calls = 0;
  const raw = structure();
  t.mock.method(globalThis, 'fetch', async () => answer(++calls % 2 ? critique : JSON.stringify(raw)));
  const first = (await submit('7 AI Tools That Save You Hours')).events[1].data;
  assert.ok(first.qaFindings.some((f) => f.category === 'numeric_conflict' && f.severity === 'critical'));
  raw.structuredExtraction.ocrText = ['10-33', 'EVEN', '5'];
  const second = (await submit('7 AI Tools')).events[1].data;
  assert.ok(!second.qaFindings.some((f) => f.category === 'numeric_conflict'));
});

import { blindReport, humanScore, sevenFactorScore } from './quality-benchmark.js';
import { readAssessment } from '../src/utils/analysis-stream.js';
import { reviewStrengths } from '../src/utils/review-strengths.js';
test('offline benchmark reuses A-stage prose, isolates the key and refuses fabricated measures', () => {
  const data = {
    ...readCritique(critique),
    visualImpact: 0,
    readability: 60,
    clarity: 70,
    curiosity: 80,
    titleThumbnailAlignment: 90,
    visualAssessments: structure().visualAssessments,
  } as unknown as import('../src/types.js').AnalysisResult;
  const report = blindReport([
    { scenario: 'professional', variant: 'C', inputHash: 'a'.repeat(64), data, attempts: [] },
  ]);
  assert.equal(report.review.length, 2);
  assert.deepEqual(report.key.map((k) => k.variant).sort(), ['B', 'C']);
  assert.equal(report.metrics[0].estimatedUsd, null);
  assert.equal(sevenFactorScore(data), 61);
  assert.equal(sevenFactorScore({ ...data, clarity: undefined }), null);
  assert.equal(
    humanScore({ accuracy: 100, story: 0, depth: 0, actionability: 0, evidence: 0, specificity: 0 }),
    25,
  );
});
test('stream loss keeps completed A, user cancellation never publishes a report', async () => {
  const line = JSON.stringify({ stage: 'structure', ...readCritique(critique) }) + '\n';
  const result = await readAssessment(new Response(line + '{'), AbortSignal.timeout(2000), () => {});
  assert.equal(result.data.creativeCritique, critique);
  assert.equal(result.data.analysisCompletion, 'partial');
  await assert.rejects(readAssessment(new Response(line), AbortSignal.abort(), () => {}));
});
test('strengths use the original quote and the linked secondary object', () => {
  const rows = reviewStrengths({
    engineVersion: 7.1,
    ...readCritique(critique),
    visualEvidence: [{ id: 'o1', label: 'screen', kind: 'object', confidence: 'high' }],
    reviewLinks: [{ sourceId: 'c0', intent: 'strength', category: 'attention', evidenceId: 'o1' }],
  } as import('../src/types.js').AnalysisResult);
  assert.equal(rows[0].evidence, 'screen');
  assert.equal(rows[0].explanation, 'The laptop stands out.');
});

import { validComparisons } from '../api/_review-links.js';
test('unknown contradiction labels cannot disappear behind a complete result', () => {
  assert.equal(
    validComparisons([
      {
        type: 'unknown',
        confidence: 'medium',
        severity: 'major',
        titleValue: '7',
        thumbnailValue: '5',
        description: 'Difference',
      },
    ]),
    false,
  );
});
test('a neutral duplicate cannot discard the edit for the same source', () => {
  const edit = structure().sourceLinks[1];
  const findings = [];
  const result = resolveCritique(
    readCritique(critique),
    [{ ...edit, intent: 'observe' }, edit],
    [
      {
        category: 'attention',
        confidence: 'high',
        status: 'evaluated',
        explanation: 'Glow',
        evidenceIds: ['o0'],
        evidence: 'laptop',
        regions: [],
      },
    ],
    new Map([['o0', { label: 'laptop', id: 'o0', kind: 'object', confidence: 'high' }]]),
    findings,
    false,
  );
  assert.equal(result.metrics.revisions, 1);
  assert.equal(findings[0].recommendedAction, edit.quote);
});
test('client timeout after a valid stream checkpoint retains its review', async () => {
  const line = JSON.stringify({ stage: 'structure', ...readCritique(critique) }) + '\n';
  const controller = new AbortController();
  const result = await readAssessment(new Response(line), controller.signal, () =>
    controller.abort(new DOMException('deadline', 'TimeoutError')),
  );
  assert.equal(result.data.creativeCritique, critique);
  assert.equal(result.data.partialReason, 'GEMINI_TIMEOUT');
});

test('transport logs only reported counts, including both images, without counting thoughts twice', async (t) => {
  const logs: string[] = [];
  let calls = 0;
  t.mock.method(console, 'info', (line) => logs.push(line));
  t.mock.method(globalThis, 'fetch', async () => {
    const result = await answer(++calls === 1 ? critique : JSON.stringify(structure())).json();
    return Response.json({
      ...result,
      usageMetadata: {
        promptTokenCount: 1000,
        candidatesTokenCount: 100,
        thoughtsTokenCount: 50,
        totalTokenCount: 1150,
        promptTokensDetails: [{ modality: 'IMAGE', tokenCount: 500 }],
      },
    });
  });
  const outcome = await runTwoStage(sdk(), input, session());
  outcome.finish('complete');
  const result = JSON.parse(logs.at(-1)!);
  assert.equal(result.attempts, 2);
  assert.equal(result.totalTokens, 2300);
  assert.equal(result.estimatedUsd, 0.00095);
  assert.doesNotMatch(logs.join(''), /laptop|TOOLS|iVBOR/);
});
test('expired common deadline prevents a second call even when A finished', async (t) => {
  let now = Date.now(),
    calls = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return answer(critique);
  });
  const outcome = await runTwoStage(sdk(), input, {
    ...session(),
    reserveSecond: async () => {
      now += 25_000;
      return true;
    },
  });
  assert.equal(calls, 1);
  assert.equal(outcome.reason, 'GEMINI_TIMEOUT');
  assert.equal(outcome.critique.creativeCritique, critique);
});
