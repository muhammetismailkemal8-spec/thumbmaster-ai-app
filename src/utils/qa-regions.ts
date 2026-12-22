import type { QaFinding, QaRegion } from '../types.js';

export function isEstimatedQaRegion(value: unknown): value is QaRegion {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { kind, x, y, width, height } = value as Record<string, unknown>;
  return kind === 'estimated' && typeof x === 'number' && typeof y === 'number' &&
    typeof width === 'number' && typeof height === 'number' &&
    x >= 0 && x < 1 && y >= 0 && y < 1 && width > 0 && height > 0 &&
    x + width <= 1 && y + height <= 1;
}

export function getQaFindingRegions(finding: QaFinding | undefined): QaRegion[] {
  return finding?.evidence.flatMap(evidence =>
    evidence.source === 'thumbnail' && evidence.provenance === 'ai_inferred' &&
    isEstimatedQaRegion(evidence.region) ? [evidence.region] : [],
  ) ?? [];
}

// Gemini object detection uses top/left/bottom/right in thousandths of the supplied image.
export function fromGeminiBox(box: unknown, tolerance: 0 | 0.01 = 0.01): QaRegion | undefined {
  if (!Array.isArray(box) || box.length !== 4 ||
      box.some(n => !Number.isFinite(n) || n < -tolerance || n > 1000 + tolerance)) return;
  // A 0–1 rectangle belongs to the contradiction contract, not Gemini's
  // thousandths. Do not silently turn it into a sub-pixel corner marker.
  if (box.every(n => n <= 1)) return;
  const [y, x, bottom, right] = box.map(n => Math.max(0, Math.min(1000, n)) / 1000);
  const region = { kind: 'estimated' as const, x, y, width: right - x, height: bottom - y };
  return isEstimatedQaRegion(region) ? region : undefined;
}

export function intersectionArea(a: QaRegion, b: QaRegion) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}
