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
