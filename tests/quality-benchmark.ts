import { randomInt } from 'node:crypto';
import type { AnalysisResult } from '../src/types.js';
import { evaluateRegions } from './region-eval.js';

// Reviewer-only data. Never imported by the application or appended to a model request.
export const scenarios = [
  ['professional', 1],
  ['poor-same-brief', 2],
  ['casino', null],
  ['complex', 6],
  ['minimal', 4],
  ['small-print', 2],
  ['text-free', 4],
  ['count-conflict', 3],
  ['equivalent-count', 5],
  ['product-model', 8],
  ['duration-overlap', 7],
  ['multiple-faces', null],
  ['product-no-face', 1],
  ['alternate-title', 3],
  ['alternate-image', 2],
] as const;

export const rubric = { accuracy: 25, specificity: 20, actionability: 20, depth: 15, story: 10, evidence: 10 };
export function humanScore(values: Record<keyof typeof rubric, number | null>) {
  let sum = 0;
  for (const key of Object.keys(rubric) as Array<keyof typeof rubric>) {
    const n = values[key];
    if (n == null || !Number.isFinite(n) || n < 0 || n > 100) return null;
    sum += n * rubric[key];
  }
  return Math.round(sum) / 100;
}

// Shadow score only. Never feed this value into production grades or checklists.
export function sevenFactorScore(data: AnalysisResult) {
  const ratings = [
    data.visualImpact,
    data.readability,
    data.clarity,
    data.curiosity,
    data.titleThumbnailAlignment,
    ...(['clutter', 'emotionalImpact'] as const).map(
      (key) => data.visualAssessments?.find((r) => r.category === key)?.score,
    ),
  ];
  if (ratings.some((n) => !Number.isFinite(n) || n! < 0 || n! > 100)) return null;
  return Math.round(ratings.reduce((sum, n, i) => sum + n! * [20, 15, 15, 15, 15, 10, 10][i], 0) / 100);
}

type Measurement = {
  model: string;
  durationMs: number | null;
  input: number | null;
  output: number | null;
  thinking: number | null;
  estimatedUsd: number | null;
};
type Run = {
  scenario: (typeof scenarios)[number][0];
  inputHash: string;
  variant: 'A' | 'C' | 'D' | 'image-only';
  data: AnalysisResult;
  attempts: Measurement[];
  regions?: Parameters<typeof evaluateRegions>[0];
};
function asText(d: AnalysisResult) {
  return [
    d.summary,
    ...(d.visualAssessments ?? []).map((r) => r.explanation),
    ...(d.qaFindings ?? []).map((f) => f.recommendedAction),
    ...(d.extraExperiments ?? []).map((r) => r.action),
  ]
    .filter(Boolean)
    .join('\n');
}
export function blindReport(runs: Run[]) {
  const samples: { scenario: string; variant: string; text: string; hash: string }[] = [];
  const metrics = runs.map(({ scenario, inputHash, variant, data, attempts, regions }) => {
    if (
      !scenarios.some(([id]) => id === scenario) ||
      !['A', 'C', 'D', 'image-only'].includes(variant) ||
      !/^[a-f0-9]{64}$/.test(inputHash) ||
      !Array.isArray(attempts) ||
      attempts.length > 2
    )
      throw Error('Invalid run');
    if (samples.some((s) => s.scenario === scenario && s.hash !== inputHash))
      throw Error('Mismatched input within scenario');
    const prose = data.creativeCritique;
    if (variant === 'C' && prose) samples.push({ scenario, variant: 'B', hash: inputHash, text: prose });
    const text =
      variant === 'A' ? asText(data) : variant === 'C' ? [prose, asText(data)].filter(Boolean).join('\n') : prose;
    if (text) samples.push({ scenario, variant, hash: inputHash, text });
    const total = (field: Exclude<keyof Measurement, 'model'>) =>
      attempts.length && attempts.every((a) => Number.isFinite(a[field]) && a[field]! >= 0)
        ? attempts.reduce((n, a) => n + a[field]!, 0)
        : null;
    return {
      scenario,
      variant,
      inputHash,
      models: attempts.map((a) => a.model),
      durationMs: total('durationMs'),
      input: total('input'),
      output: total('output'),
      thinking: total('thinking'),
      estimatedUsd: total('estimatedUsd'),
      sourceCount: data.critiqueSegments?.length ?? null,
      linked: data.reviewLinks ? new Set(data.reviewLinks.map((l) => l.sourceId)).size : null,
      regions: regions ? evaluateRegions(regions) : null,
      shadow: sevenFactorScore(data),
      base: data.rawScore ?? null,
    };
  });
  for (let i = samples.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [samples[i], samples[j]] = [samples[j], samples[i]];
  }
  return {
    review: samples.map(({ scenario, text }, i) => ({
      id: i + 1,
      scenario,
      text,
      ratings: Object.fromEntries(Object.keys(rubric).map((k) => [k, null])),
      hallucinations: null,
      falsePositives: null,
      missedIssues: null,
      ocrErrors: null,
      expectedEdits: null,
      preservedEdits: null,
      notes: '',
    })),
    key: samples.map(({ variant, scenario, hash }, i) => ({ id: i + 1, variant, scenario, hash })),
    metrics,
  };
}
