import { VISUAL_LIMITS, type StructuredExtraction, type VisualEvidence } from '../src/types.js';

// Source offsets are local to a single response. Never compact before assigning IDs:
// removing an invalid item must not silently retarget the next reference.
export function evidenceIndex(extraction?: Partial<StructuredExtraction>) {
  const entries = new Map<string, VisualEvidence>();
  let received = 0;
  const level = extraction?.confidenceLevel?.trim().toLowerCase();
  const confidence = level === 'high' ? 'high' : level && level !== 'medium' ? 'low' : 'medium';
  function add(labels: string[] = [], kind: VisualEvidence['kind']) {
    received += labels.length;
    labels.forEach((label, index) => {
      if (!label?.trim() || label.length > VISUAL_LIMITS.evidence ||
          /^\[?(unknown|unclear|unreadable|illegible|n\/a|\?+)\]?$/i.test(label.trim())) return;
      const id = (kind === 'text' ? 't' : 'o') + index;
      entries.set(id, { id, kind, label, confidence });
    });
  }
  add(extraction?.visibleObjects, 'object');
  add(extraction?.ocrText, 'text');
  return { entries, received };
}

export function evidenceDiagnostics() {
  return {
    receivedEvidence: 0, validEvidence: 0, matchedReferences: 0, unresolvedReferences: 0,
    assessmentIssues: { MISSING_EVIDENCE_ID:0, UNKNOWN_EVIDENCE_ID:0, DUPLICATE_EVIDENCE_ID:0,
      AMBIGUOUS_EVIDENCE:0, ASSESSMENT_EVIDENCE_MISMATCH:0, INVALID_ASSESSMENT_STATUS:0 },
    regionIssues: { MISSING_EVIDENCE_ID:0, UNKNOWN_EVIDENCE_ID:0, DUPLICATE_EVIDENCE_ID:0,
      AMBIGUOUS_EVIDENCE:0, ASSESSMENT_EVIDENCE_MISMATCH:0, REGION_EVIDENCE_MISMATCH:0,
      INVALID_ASSESSMENT_STATUS:0 },
  };
}

type Diagnostics = ReturnType<typeof evidenceDiagnostics>;
export function resolveReferences(ids: unknown, index: Map<string,VisualEvidence>, stats: Diagnostics,
  textOnly: boolean, allowed?: string[]) {
  const items: VisualEvidence[] = [];
  const seen = new Set<string>();
  let error: keyof Diagnostics['regionIssues'] | undefined;
  for (const id of Array.isArray(ids) && ids.length ? ids : [undefined]) {
    const item = typeof id === 'string' && index.get(id);
    const reason = !id ? 'MISSING_EVIDENCE_ID' : !item ? 'UNKNOWN_EVIDENCE_ID' :
      seen.has(id) ? 'DUPLICATE_EVIDENCE_ID' :
      allowed && !allowed.includes(id) ? 'REGION_EVIDENCE_MISMATCH' :
      textOnly && item.kind !== 'text' ? 'ASSESSMENT_EVIDENCE_MISMATCH' : undefined;
    if (reason || !item) {
      stats.unresolvedReferences++;
      error ??= reason;
    } else {
      items.push(item);
      stats.matchedReferences++;
      seen.add(id);
    }
  }
  return { items, error };
}
