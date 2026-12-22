import { qaRuleKey } from './qa-identity.js';
import type { QaFinding, QaImageMeasurementCategory } from '../types.js';

export const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_IMAGE_BYTES = 2.25 * 1024 * 1024;

type ImageFormat = 'JPEG' | 'PNG' | 'WebP';
type ImageScope = 'source_image' | 'processed_image';
type DecodedImage = { width: number; height: number; close(): void };

function detectFormat(bytes: Uint8Array): ImageFormat | undefined {
  const startsWith = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
  if (startsWith([0xff, 0xd8, 0xff])) return 'JPEG';
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'PNG';
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return 'WebP';
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

export async function measureThumbnail<T extends DecodedImage = ImageBitmap>(
  blob: Blob,
  scope: ImageScope,
  decode: (blob: Blob) => Promise<T> = createImageBitmap as (blob: Blob) => Promise<T>,
): Promise<{ image: T; findings: QaFinding[] }> {
  const format = detectFormat(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
  if (!format) throw new Error('Unsupported image file. Select a JPEG, PNG, or WebP file.');
  const image = await decode(blob).catch(() => {
    throw new Error('The image could not be decoded.');
  });
  const { width, height } = image;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    image.close();
    throw new Error('The image pixel dimensions could not be measured.');
  }

  const limit = scope === 'source_image' ? MAX_SOURCE_IMAGE_BYTES : MAX_UPLOAD_IMAGE_BYTES;
  const delta = Math.abs(width / height - 16 / 9);
  const preferredRatio = delta <= 0.002;
  // Below 1.5% relative width difference the crop is small. Keep the measurement as advice.
  const nearWidescreen = delta <= 16 / 9 * 0.015 + Number.EPSILON;
  const divisor = gcd(width, height);

  const finding = (
    category: QaImageMeasurementCategory, description: string, value: string,
    severity: QaFinding['severity'], rule: string, threshold?: string,
  ): QaFinding => {
    const id = `${scope}-${category}`;
    return {
      id, ruleKey: qaRuleKey(category, scope), fingerprint: id, category, description, severity,
      checkType: 'browser_image_measurement', confidence: 'high',
      ...(severity === 'passed' ? { action: 'NO_CHANGE' as const } : {}),
      measurement: { rule, threshold },
      evidence: [{ source: scope, provenance: 'browser_image', value }],
    };
  };

  return {
    image,
    findings: [
      finding('image_dimensions', 'Pixel dimensions', `${width} × ${height} px`, width >= 1280 && height >= 720 ? 'passed' : 'major',
        'Application recommendation for thumbnail resolution.', 'At least 1,280 × 720 px'),
      finding('image_aspect_ratio', 'Aspect ratio', `${width / divisor}:${height / divisor}`, preferredRatio ? 'passed' : nearWidescreen ? 'minor' : 'major',
        'Application recommendation for a widescreen thumbnail.', '16:9 ± 0.002 (width ÷ height)'),
      finding('image_format', 'File format', format, 'passed',
        'The file signature identifies a supported format and the browser decoded it.', 'JPEG, PNG or WebP'),
      finding('image_file_size', 'File size', `${blob.size.toLocaleString('en-US')} bytes`, blob.size <= limit ? 'passed' : 'major',
        'Encoded file bytes compared with the application upload limit.',
        `${limit.toLocaleString('en-US')} bytes maximum`),
    ],
  };
}

// Percentiles of sampled sRGB luma, not WCAG contrast or a design score.
export function lumaPercentiles(pixels: Uint8ClampedArray) {
  if (!pixels.length || pixels.length % 4) return;
  const bins = new Uint32Array(256);
  for (let i=0; i<pixels.length; i+=4) {
    bins[Math.round(.2126*pixels[i] + .7152*pixels[i+1] + .0722*pixels[i+2])]++;
  }
  function percentile(p: number) {
    let sum = 0;
    return bins.findIndex(n => (sum += n) >= p * pixels.length / 4);
  }
  return { p10: percentile(.1), median: percentile(.5), p90: percentile(.9) };
}

export function sampleLuma(source: HTMLCanvasElement) {
  try {
    const surface = document.createElement('canvas');
    const scale = Math.min(1,128/Math.max(source.width,source.height));
    surface.width = Math.max(1,Math.round(scale*source.width));
    surface.height = Math.max(1,Math.round(scale*source.height));
    const ctx = surface.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(source,0,0,surface.width,surface.height);
    return lumaPercentiles(ctx.getImageData(0,0,surface.width,surface.height).data);
  } catch {
    return undefined;
  }
}
