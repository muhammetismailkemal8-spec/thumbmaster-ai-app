import { VISUAL_KEYS } from '../types';

// A complete first event is also a recovery point if the connection is lost
// while the server organizes the report. Never recover an explicit user cancellation.
export async function readAssessment(response: Response, signal: AbortSignal, onReview: () => void) {
  if (!response.body) throw new Error('missing_stream');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let review: string | undefined;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      buffer += value;
      let boundary: number;
      while ((boundary = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (
          !review &&
          event?.stage === 'structure' &&
          event.critiqueStatus === 'complete' &&
          typeof event.creativeCritique === 'string' &&
          event.creativeCritique.trim()
        ) {
          review = event.creativeCritique;
          onReview();
        } else if (
          review &&
          event?.success === true &&
          event.data?.creativeCritique === review &&
          event.data.engineVersion === 7.1 &&
          ['complete', 'partial'].includes(event.data.analysisCompletion)
        ) {
          return event;
        } else throw new Error('invalid_event');
      }
    }
  } catch (error) {
    if (!review || (signal.aborted && signal.reason?.name !== 'TimeoutError')) throw error;
  } finally {
    reader.releaseLock();
  }
  if (!review) throw new Error('missing_critique');
  return {
    success: true,
    data: {
      creativeCritique: review,
      critiqueStatus: 'complete',
      critiqueVersion: '7.1',
      engineVersion: 7.1,
      reportVersion: 2,
      analysisCompletion: 'partial',
      partialReason: signal.aborted ? 'GEMINI_TIMEOUT' : 'connection',
      qaFindings: [],
      qaFindingsUnavailable: true,
      visualAssessments: [],
      locatedCategories: 0,
      coverage: { core: 0, visual: 0, missingVisual: VISUAL_KEYS },
    },
  };
}
