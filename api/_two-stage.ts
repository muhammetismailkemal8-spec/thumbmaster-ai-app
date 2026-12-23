import type { GoogleGenAI, GenerateContentParameters } from '@google/genai';
import { critiqueRequest, readCritique, type ReviewInput, type Critique } from './_critique.js';
import { structureRequest } from './_structure.js';
import { geminiFailure, ResponseFailure, usageSummary } from './_gemini-errors.js';
import { modelResponseFitsBudget, validModelObject } from './_model-response.js';

type Stage = 'critique' | 'structure';
type Usage = ReturnType<typeof usageSummary>;
type Controls = {
  signal: AbortSignal;
  reserveSecond: () => Promise<boolean>;
  requestId: string;
  onCritique: (critique: Critique) => void;
};

export async function runTwoStage(ai: GoogleGenAI, input: ReviewInput, controls: Controls) {
  const start = Date.now();
  const signal = AbortSignal.any([controls.signal, AbortSignal.timeout(25_000)]);
  let attempts = 0;
  const usage: Usage[] = [];
  const totals: (number | null)[] = [];
  const log = (event: object) =>
    console.info(
      JSON.stringify({
        operation: 'analyze-thumbnail',
        architecture: '7.1',
        requestId: controls.requestId,
        ...event,
      }),
    );
  const check = () => {
    signal.throwIfAborted();
    if (Date.now() - start >= 25_000) throw new DOMException('Deadline', 'TimeoutError');
  };
  async function call(stage: Stage, request: GenerateContentParameters) {
    check();
    const before = Date.now();
    const event = { stage, model: request.model, attempt: ++attempts, remainingMs: 25_000 - (before - start) };
    let stats: Usage | undefined;
    try {
      const response = await ai.models.generateContent(request);
      check();
      stats = usageSummary(response, request.model);
      usage.push(stats);
      const total = response.usageMetadata?.totalTokenCount;
      totals.push(Number.isSafeInteger(total) && total >= 0 ? total : null);
      const candidate = response.candidates?.[0];
      if (
        response.promptFeedback?.blockReason ||
        ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(
          candidate?.finishReason ?? '',
        )
      )
        throw new ResponseFailure('GEMINI_SAFETY_BLOCKED');
      if (candidate?.finishReason === 'MAX_TOKENS') throw new ResponseFailure('GEMINI_TRUNCATED');
      if (!candidate) throw new ResponseFailure('GEMINI_EMPTY_RESPONSE');
      if (candidate.finishReason !== 'STOP') throw new ResponseFailure('GEMINI_INCOMPLETE');
      // Only display final text. Avoid SDK warnings for unexpected, non-text parts.
      const text = candidate.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('');
      if (!text?.trim()) throw new ResponseFailure('GEMINI_EMPTY_RESPONSE');
      if (!modelResponseFitsBudget(text)) throw new ResponseFailure('GEMINI_INCOMPLETE');
      log({
        ...event,
        ...stats,
        promptVersion: '7.1',
        durationMs: Date.now() - before,
        length: text.length,
        transportComplete: true,
      });
      return text;
    } catch (err) {
      const error = signal.aborted ? signal.reason : err;
      log({
        ...event,
        ...stats,
        promptVersion: '7.1',
        durationMs: Date.now() - before,
        transportComplete: false,
        ...geminiFailure(error),
        cancelled: controls.signal.aborted,
      });
      throw error;
    }
  }
  const finish = (status: string, metrics: object = {}) =>
    log({
      stage: 'result',
      status,
      attempts,
      durationMs: Date.now() - start,
      totalTokens:
        attempts > 0 && totals.length === attempts && totals.every((n) => n !== null)
          ? totals.reduce((a, b) => a + b, 0)
          : null,
      estimatedUsd:
        attempts > 0 && usage.length === attempts && usage.every((u) => u.estimatedUsd !== null)
          ? usage.reduce((sum, u) => sum + u.estimatedUsd!, 0)
          : null,
      ...metrics,
    });
  let critique: Critique;
  try {
    critique = readCritique(await call('critique', critiqueRequest(input, signal)));
  } catch (error) {
    finish(controls.signal.aborted ? 'cancelled' : 'failed', geminiFailure(error));
    throw error;
  }
  const partial = (reason: string) => {
    finish('partial', { reason });
    return { critique, reason, raw: undefined, finish };
  };
  try {
    check();
    if (!(await controls.reserveSecond())) return partial('preview_limit');
    check();
    controls.onCritique(critique);
    const raw: unknown = JSON.parse(await call('structure', structureRequest(input, critique, signal)));
    if (!validModelObject(raw)) return partial('invalid_structure');
    return { critique, raw: raw as Record<string, unknown>, reason: undefined, finish };
  } catch (error) {
    if (controls.signal.aborted) {
      finish('cancelled');
      throw error;
    }
    return partial(error instanceof SyntaxError ? 'invalid_json' : geminiFailure(error).errorCode);
  }
}
