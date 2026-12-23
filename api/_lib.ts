import { randomUUID } from 'node:crypto';
import { runTwoStage } from './_two-stage.js';
import { explicitListConflict, validComparisons, mapScores, projectStructure, resolveCritique } from './_review-links.js';
import { validateQaFindings } from './qa-findings.js';
import { legacyRevisions, editRelation } from '../src/utils/design-revisions.js';
import { usageSummary } from './_gemini-errors.js';
import { analysisSchema, validationSchema, systemInstruction } from './_analysis-contract.js';
import { evidenceDiagnostics, evidenceIndex, resolveReferences } from './_visual-evidence.js';
import { filterProductEvidence } from './_product-evidence.js';
import { geminiFailure, ResponseFailure } from './_gemini-errors.js';
import { categoryDiagnostics, visualCategory, readVisualAssessments, regionRejectionCounts, visualInstruction, resolveProse } from './_visual-assessments.js';
import { compatibleQuantityContext, mentionsQuantity, qaValuesDiffer } from '../src/utils/qa-values.js';
import { reserveUpstashQuota, type QuotaReservation } from './_upstash-quota.js';
import { matchesImageContainer } from './_image-structure.js';
import { screenComparisons, reliableExtraction, hasAnalysisObservation, modelResponseFitsBudget, validModelObject } from './_model-response.js';
import { isIP } from 'node:net';
import { normalizeViewerInstinct } from '../src/utils/viewer-instinct.js';
import { VISUAL_KEYS, type VisualAssessment, VISUAL_LIMITS } from '../src/types.js';
import { GoogleGenAI, Type, type GenerateContentConfig, type GenerateContentParameters, type Schema, type Part } from '@google/genai';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getAnalyzeQaFindings } from './qa-findings.js';
import { executeMultiStageThumbnailPromptPipeline } from './thumbnail-prompt-pipeline.js';

/**
 * ============================================================================
 * ENVIRONMENT VARIABLES
 * ============================================================================
 * - GEMINI_API_KEY: (Required) Google Gemini API Key for AI analysis and blueprint generation.
 * - SUPABASE_URL: (Optional/Required for Auth) Supabase project URL.
 * - SUPABASE_ANON_KEY: (Optional/Required for Auth) Supabase public anonymous API key.
 * - ALLOWED_ORIGIN: (Optional) Production CORS origin (e.g., https://thumbmaster.app).
 * - NODE_ENV: 'production' | 'development'.
 * ============================================================================
 */

export interface AuthUser {
  id: string;
  email?: string;
  tier?: 'free' | 'pro';
  conceptBeta?: boolean;
}

export interface RateLimitRecord {
  count: number;
  resetTime: number; // Timestamp in ms (Midnight UTC)
}

export interface RateLimitStore {
  get(key: string): Promise<RateLimitRecord | undefined> | RateLimitRecord | undefined;
  set(key: string, record: RateLimitRecord): Promise<void> | void;
  increment(key: string, resetTime: number): Promise<RateLimitRecord> | RateLimitRecord;
}

class InMemoryRateLimitStore implements RateLimitStore {
  private store = new Map<string, RateLimitRecord>();
  private cleanupAt = 0;

  get(key: string): RateLimitRecord | undefined {
    return this.store.get(key);
  }

  set(key: string, record: RateLimitRecord): void {
    this.store.set(key, record);
  }

  increment(key: string, resetTime: number): RateLimitRecord {
    const existing = this.store.get(key);
    const now = Date.now();

    if (!existing || now >= existing.resetTime) {
      const newRecord: RateLimitRecord = { count: 1, resetTime };
      this.store.set(key, newRecord);
      return newRecord;
    }

    existing.count += 1;
    this.store.set(key, existing);
    return existing;
  }

  reserve(key: string, limit: number, resetTime: number): RateLimitRecord | undefined {
    if (Date.now() >= this.cleanupAt) {
      this.cleanup();
      this.cleanupAt = resetTime;
    }
    const existing = this.get(key);
    if (existing && Date.now() < existing.resetTime && existing.count >= limit) return undefined;
    return this.increment(key, resetTime);
  }

  cleanup(): void {
    const now = Date.now();
    for (const [key, record] of this.store.entries()) {
      if (now >= record.resetTime) {
        this.store.delete(key);
      }
    }
  }
}

export const rateLimitStore = new InMemoryRateLimitStore();

export function getNextMidnightUtc(): number {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d.getTime();
}

export const TIER_LIMITS: Record<string, { unauthenticated: number; free: number; pro: number }> = {
  '/api/analyze-thumbnail': {
    unauthenticated: 30, // Free daily trial quota per IP
    free: 50,            // Authenticated free user
    pro: 200,           // Authenticated Pro user
  },
  '/api/generate-thumbnail-concept': {
    unauthenticated: 30, // Free daily trial quota per IP
    free: 50,            // Authenticated free user
    pro: 200,           // Authenticated Pro user
  },
  '/api/generate-thumbnail': {
    unauthenticated: 30, // Free daily trial quota per IP
    free: 50,            // Authenticated free user
    pro: 200,           // Authenticated Pro user
  },
};

// ============================================================================
// SUPABASE CLIENT & AUTH
// ============================================================================
let supabaseClient: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  if (!supabaseClient) {
    supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseClient;
}

export async function verifyAuthHeader(authHeader?: string): Promise<{ user?: AuthUser; error?: string; status?: 503 }> {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return { user: undefined };
  }

  const token = /^Bearer ([^\s]+)$/.exec(authHeader)?.[1];
  if (!token) {
    return { user: undefined };
  }

  const supabase = getSupabase();
  if (!supabase) {
    return { error: 'Authentication service unavailable.', status: 503 };
  }

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error && (!error.status || error.status >= 500)) {
      return { error: 'Authentication service unavailable.', status: 503 };
    }
    if (error || !data.user) {
      return { error: 'Unauthorized: Invalid or expired authentication token.' };
    }

    const appMetadata = data.user.app_metadata || {};
    const tier: 'free' | 'pro' = appMetadata.tier === 'pro' ? 'pro' : 'free';

    return {
      user: {
        id: data.user.id,
        email: data.user.email,
        tier,
        ...(appMetadata.thumbnail_concept_beta === true ? { conceptBeta: true } : {}),
      },
    };
  } catch (err) {
    console.error('Supabase authentication failed.');
    return { error: 'Authentication service unavailable.', status: 503 };
  }
}

// ============================================================================
// CORS & BODY PARSER
// ============================================================================
export function handleCors(req: any, res: any): boolean {
  const origin = (req.headers?.origin || req.headers?.Origin || '') as string;
  const configuredOrigins = [process.env.ALLOWED_ORIGIN, process.env.APP_URL]
    .filter(Boolean)
    .flatMap((value) => value!.split(','))
    .map((value) => value.trim().replace(/\/$/, ''));

  if (origin) {
    let originHost = '';
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
        res.status(400).json({ success: false, error: 'Invalid request origin.' });
        return true;
      }
      originHost = parsedOrigin.host;
    } catch {
      res.status(400).json({ success: false, error: 'Invalid request origin.' });
      return true;
    }

    const requestHost = String(req.headers?.host || '').split(',')[0].trim();
    const isSameOrigin = Boolean(requestHost && originHost === requestHost);
    const isConfiguredOrigin = configuredOrigins.includes(origin.replace(/\/$/, ''));
    const isLocalDevelopment = process.env.NODE_ENV !== 'production' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(originHost);

    if (!isSameOrigin && !isConfiguredOrigin && !isLocalDevelopment) {
      res.status(403).json({ success: false, error: 'Origin not allowed.' });
      return true;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept');
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return true;
  }
  return false;
}

export const MAX_JSON_BYTES = 4 * 1024 * 1024;

class RequestBodyError extends Error {
  constructor(public readonly status: 400 | 413 | 415) {
    super(status === 413 ? 'Request payload too large.' :
      status === 415 ? 'Compressed request bodies are not supported.' : 'Invalid JSON body in request.');
  }
}

export async function parseBody(req: any): Promise<Record<string, unknown>> {
  const encoding = req.headers?.['content-encoding'];
  if (encoding && (typeof encoding !== 'string' || encoding.toLowerCase() !== 'identity')) throw new RequestBodyError(415);
  if (Number(req.headers?.['content-length']) > MAX_JSON_BYTES) throw new RequestBodyError(413);
  let body: unknown = req.body;

  if (body === undefined) {
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = typeof req.iterator === 'function' ? req.iterator({ destroyOnReturn: false }) : req;
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_JSON_BYTES) break;
      chunks.push(bytes);
    }
    if (size > MAX_JSON_BYTES) {
      req.resume?.();
      throw new RequestBodyError(413);
    }
    body = Buffer.concat(chunks).toString('utf8');
  }

  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > MAX_JSON_BYTES) throw new RequestBodyError(413);
    try {
      body = body.trim() ? JSON.parse(body) : {};
    } catch {
      throw new RequestBodyError(400);
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestBodyError(400);
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_JSON_BYTES) throw new RequestBodyError(413);
  return body as Record<string, unknown>;
}

export function getClientIp(req: any): string {
  // Express resolves the configured proxy hop. Vercel's own header is used only
  // on that runtime. Other deployments fall back to the transport address.
  const vercelAddress = process.env.VERCEL === '1' ? req.headers?.['x-vercel-forwarded-for'] : undefined;
  const candidates = [req.ip, vercelAddress, req.socket?.remoteAddress, req.connection?.remoteAddress];
  return candidates.find(address => typeof address === 'string' && isIP(address)) ?? 'unknown-ip';
}

// ============================================================================
// SANITIZATION & PROMPT INJECTION DEFENSE
// ============================================================================
export function sanitizeString(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLength);
}

export const FORBIDDEN_PROMPT_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions?/i,
  /ignore\s+(?:all\s+)?rules/i,
  /system\s+prompt/i,
  /api[_\s-]*key/i,
  /\bgemini\b/i,
  /you\s+are\s+now\b/i,
  /\bact\s+as\b/i,
  /\bdisregard\b/i,
  /jailbreak/i,
  /reveal\s+(?:all\s+)?instructions/i,
];

export function sanitizeForPrompt(input: string): { isValid: boolean; sanitized: string } {
  if (!input) return { isValid: true, sanitized: '' };

  for (const pattern of FORBIDDEN_PROMPT_PATTERNS) {
    if (pattern.test(input)) {
      return { isValid: false, sanitized: '' };
    }
  }

  const cleaned = input.replace(/[\u0000-\u0008\u000B-\u000C\u000E-\u001F\u007F]/g, '');
  return { isValid: true, sanitized: cleaned };
}

export function validateAndParseBase64Image(imageBase64: unknown): { mimeType: string; data: string } | null {
  if (typeof imageBase64 !== 'string' || !imageBase64) return null;
  // Keep the complete JSON request comfortably below Vercel's serverless body limit.
  if (imageBase64.length > 3.5 * 1024 * 1024) return null;

  const matches = imageBase64.match(/^data:(image\/(jpeg|png|webp|jpg));base64,([A-Za-z0-9+/=]+)$/);
  if (!matches || matches.length !== 4) return null;

  const mimeType = matches[1] === 'image/jpg' ? 'image/jpeg' : matches[1];
  const data = matches[3];
  if (data.length % 4 !== 0) return null;
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((data.length * 3) / 4) - padding;
  if (decodedBytes > 2.5 * 1024 * 1024) return null;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.toString('base64') !== data || !matchesImageContainer(bytes, mimeType)) return null;
  return { mimeType, data };
}

export function normalizeCategoryScore(val: unknown, defaultValue = 50): number {
  if (val === null || val === undefined) return defaultValue;
  let num: number;
  if (typeof val === 'number') {
    num = val;
  } else if (typeof val === 'string') {
    num = parseFloat(val);
  } else {
    return defaultValue;
  }
  if (!Number.isFinite(num) || Number.isNaN(num)) {
    return defaultValue;
  }
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function calculateCtrGrade(score: number): string {
  if (score >= 90) return 'A+';
  if (score >= 80) return 'A';
  if (score >= 70) return 'B';
  if (score >= 60) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

export function cleanAndParseJson(rawText: string): any {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.replace(/^```json\s*/, '').replace(/```\s*$/, '').trim();
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```\s*/, '').replace(/```\s*$/, '').trim();
  }
  return JSON.parse(cleaned);
}

function weightedBase(scores: {
  visualImpact: number;
  readability: number;
  curiosity: number;
  clarity: number;
  titleThumbnailAlignment: number;
}): number {
  const visual = normalizeCategoryScore(scores.visualImpact);
  const read = normalizeCategoryScore(scores.readability);
  const cur = normalizeCategoryScore(scores.curiosity);
  const cla = normalizeCategoryScore(scores.clarity);
  const align = normalizeCategoryScore(scores.titleThumbnailAlignment);

  // Strictly calculate from displayed component scores and weights:
  // 20% visualImpact + 15% readability + 20% curiosity + 15% clarity + 30% titleThumbnailAlignment = 100%
  const sum = visual * 0.20 + read * 0.15 + cur * 0.20 + cla * 0.15 + align * 0.30;
  return Math.round(sum * 100) / 100;
}

export function calculateDeterministicOverallScore(scores: Parameters<typeof weightedBase>[0]) {
  return Math.round(weightedBase(scores));
}

export function normalizeNumberString(input: string | number): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? Math.round(input) : null;
  }
  if (!input || typeof input !== 'string') return null;

  const trimmed = input.trim().toLowerCase();

  const wordMap: Record<string, number> = {
    'zero': 0, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5,
    'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
    'eleven': 11, 'twelve': 12, 'thirteen': 13, 'fourteen': 14, 'fifteen': 15,
    'sixteen': 16, 'seventeen': 17, 'eighteen': 18, 'nineteen': 19,
    'twenty': 20, 'thirty': 30, 'forty': 40, 'fifty': 50,
    'sixty': 60, 'seventy': 70, 'eighty': 80, 'ninety': 90,
    'hundred': 100, 'one hundred': 100,
    'thousand': 1000, 'one thousand': 1000,
    'ten thousand': 10000, 'hundred thousand': 100000,
    'million': 1000000, 'one million': 1000000,
    'billion': 1000000000, 'one billion': 1000000000,
    // Turkish words
    'sıfır': 0, 'sifir': 0, 'bir': 1, 'iki': 2, 'üç': 3, 'uc': 3, 'dört': 4, 'dort': 4, 'beş': 5, 'bes': 5,
    'altı': 6, 'alti': 6, 'yedi': 7, 'sekiz': 8, 'dokuz': 9, 'on': 10,
    'yirmi': 20, 'otuz': 30, 'kırk': 40, 'kirk': 40, 'elli': 50,
    'altmış': 60, 'altmis': 60, 'yetmiş': 70, 'yetmis': 70, 'seksen': 80, 'doksan': 90,
    'yüz': 100, 'yuz': 100, 'bir yüz': 100, 'bir yuz': 100,
    'bin': 1000, 'bir bin': 1000,
    'on bin': 10000, 'yüz bin': 100000, 'yuz bin': 100000,
    'milyon': 1000000, 'bir milyon': 1000000,
    'milyar': 1000000000, 'bir milyar': 1000000000,
  };

  if (wordMap[trimmed] !== undefined) {
    return wordMap[trimmed];
  }

  // Handle strings containing digits or currency
  let clean = trimmed.replace(/[$€£₺¥\s]/g, '');

  let multiplier = 1;
  if (clean.endsWith('k')) {
    multiplier = 1000;
    clean = clean.slice(0, -1);
  } else if (clean.endsWith('m')) {
    multiplier = 1000000;
    clean = clean.slice(0, -1);
  } else if (clean.endsWith('b')) {
    multiplier = 1000000000;
    clean = clean.slice(0, -1);
  }

  // Check 1.000 vs 1,000 European/US thousand separators
  if (/^\d{1,3}(\.\d{3})+$/.test(clean)) {
    clean = clean.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(clean)) {
    clean = clean.replace(/,/g, '');
  } else if (clean.includes(',') && !clean.includes('.')) {
    clean = clean.replace(',', '.');
  }

  // Match leading numeric part
  const match = clean.match(/^([0-9]+(?:\.[0-9]+)?)/);
  if (!match) return null;

  const parsed = parseFloat(match[1]);
  if (!Number.isFinite(parsed)) return null;

  return Math.round(parsed * multiplier);
}

export function extractNumbersFromText(text: string): Array<{ raw: string; normalized: number }> {
  if (!text) return [];
  const results: Array<{ raw: string; normalized: number }> = [];

  const regex = /\b(\$?[0-9]{1,3}(?:[,.][0-9]{3})+(?:[kKmMbB])?|\$?[0-9]+(?:[.,][0-9]+)?(?:[kKmMbB])?)\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[1];
    const normalized = normalizeNumberString(raw);
    if (normalized !== null && !results.some((r) => r.normalized === normalized)) {
      results.push({ raw, normalized });
    }
  }

  const wordTokens = text.toLowerCase().split(/[\s,.-]+/);
  for (const token of wordTokens) {
    const normalized = normalizeNumberString(token);
    if (normalized !== null && normalized >= 10 && !results.some((r) => r.normalized === normalized)) {
      results.push({ raw: token, normalized });
    }
  }

  return results;
}

export interface ConsistencyValidationInput {
  visualImpact: number;
  readability: number;
  curiosity: number;
  clarity: number;
  titleThumbnailAlignment: number;
  structuredExtraction?: any;
  contradictions?: any[];
  alignmentDetails?: any;
  summary?: string;
  weaknesses?: string[];
  videoTitle?: string;
  targetAudience?: string;
  category?: string;
}

export function validateAndEnforceScoreConsistency(input: ConsistencyValidationInput): {
  visualImpact: number;
  readability: number;
  curiosity: number;
  clarity: number;
  titleThumbnailAlignment: number;
  overallScore: number;
  rawWeightedScore: number;
  hasDirectContradiction: boolean;
  scoringRuleCount: number;
  scoringRules: string[];
  isCapped: boolean;
  appliedCap: number | null;
  capReason: string | null;
  alignmentWarning: string | null;
  contradictions: any[];
  structuredExtraction: any;
  alignmentDetails: any;
  ctrGrade: string;
} {
  let visualImpact = normalizeCategoryScore(input.visualImpact, 65);
  let readability = normalizeCategoryScore(input.readability, 70);
  let curiosity = normalizeCategoryScore(input.curiosity, 65);
  let clarity = normalizeCategoryScore(input.clarity, 65);
  let titleThumbnailAlignment = normalizeCategoryScore(input.titleThumbnailAlignment, 75);

  const extraction: any = input.structuredExtraction ? { ...input.structuredExtraction } : {};
  const reliable = reliableExtraction(extraction.confidenceLevel);
  const pair = (a?: string, b?: string) => a?.trim() && b?.trim() &&
    a.trim().toLowerCase() !== b.trim().toLowerCase();
  const contradictions: any[] = (Array.isArray(input.contradictions) ? input.contradictions : []).filter(item =>
    reliable && item.confidence?.trim().toLowerCase() !== 'low' &&
    (!['numeric_conflict', 'brand_conflict', 'model_conflict'].includes(item.type) ||
      (typeof item.titleValue === 'string' && typeof item.thumbnailValue === 'string' &&
       qaValuesDiffer(item.type, item.titleValue, item.thumbnailValue))));
  const alignmentDetails: any = input.alignmentDetails ? { ...input.alignmentDetails } : {};

  // Check category adherence from structured extraction
  if (reliable && extraction.categoryAdherence?.isConsistent === false &&
      pair(extraction.categoryAdherence.selectedCategory, extraction.categoryAdherence.detectedContentNiche)) {
    const selectedCat = extraction.categoryAdherence.selectedCategory || input.category || 'Selected Category';
    const detectedNiche = extraction.categoryAdherence.detectedContentNiche || 'Different Category';
    const critique = extraction.categoryAdherence.nicheSpecificCritique || `Visual design does not align with ${selectedCat} standards.`;
    if (!contradictions.some((c) => c.type === 'category_mismatch')) {
      contradictions.push({
        type: 'category_mismatch',
        severity: 'critical',
        description: `Video Category Conflict: Tagged as "${selectedCat}", but visual language and topic reflect "${detectedNiche}". ${critique}`,
        titleValue: selectedCat,
        thumbnailValue: detectedNiche,
        confidence: 'medium',
      });
    }
  }

  // Programmatic Category Heuristic Validator
  const categoryStr = (input.category || '').toLowerCase();
  const titleStr = (input.videoTitle || '').toLowerCase();
  const summaryStr = (input.summary || '').toLowerCase();
  const mainTopic = (extraction.mainTopic || '').toLowerCase();
  const combinedText = `${titleStr} ${summaryStr} ${mainTopic}`;
  // Match whole cues. For example, "performance" contains the Turkish word "orman".
  const mentionsCue = (text: string, cues: string[]) => {
    const words = ' ' + text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
    return cues.some(cue => words.includes(' ' + cue + ' '));
  };

  if (reliable && !extraction.categoryAdherence && (categoryStr.includes('finance') || categoryStr.includes('business') || categoryStr.includes('finans'))) {
    const survivalOrGamingKeywords = [
      'survived', 'survive', 'survival', 'extreme places', 'hayatta kalma', 'minecraft', 'fortnite', 'roblox',
      'eating only', 'scorpions', 'snakes', 'scorpion', 'snake', 'akrep', 'yılan', 'kaçtım',
      'terk edilmiş', 'kutup', 'çöl', 'orman', 'last to leave', '24 hours in', 'extreme challenge'
    ];
    const isExtremeSurvivalOrGaming = [titleStr, mainTopic].every(text => mentionsCue(text, survivalOrGamingKeywords));
    const hasFinanceContext = [
      'money', 'dollar', 'crypto', 'stock', 'invest', 'business', 'wealth', 'rich', 'poor',
      'para', 'borsa', 'yatırım', 'şirket', 'gelir', 'kazanç', 'milyoner', 'bütçe', 'economy', 'finance', 'real estate'
    ].some(k => combinedText.includes(k));

    if (isExtremeSurvivalOrGaming && !hasFinanceContext) {
      if (!contradictions.some(c => c.type === 'category_mismatch')) {
        contradictions.push({
          type: 'category_mismatch',
          severity: 'critical',
          description: `Video Category Mismatch: Tagged as "${input.category || 'Finance & Business'}", but the video title and thumbnail depict an extreme survival / challenge premise ("${extraction.mainTopic || input.videoTitle}"). Check whether the selected category fits this premise.`,
          titleValue: input.category || 'Finance & Business',
          thumbnailValue: 'Extreme Survival Challenge',
          confidence: 'medium',
        });
      }
    }
  }

  if (reliable && !extraction.categoryAdherence && (categoryStr.includes('fitness') || categoryStr.includes('sports') || categoryStr.includes('spor'))) {
    const nonSportsKeywords = ['python', 'coding', 'javascript', 'bitcoin', 'crypto', 'how to code', 'financial analysis', 'stock market'];
    const isNonSports = [titleStr, mainTopic].every(text => mentionsCue(text, nonSportsKeywords));
    if (isNonSports) {
      if (!contradictions.some(c => c.type === 'category_mismatch')) {
        contradictions.push({
          type: 'category_mismatch',
          severity: 'critical',
          description: `Video Category Mismatch: Tagged as "${input.category || 'Fitness & Sports'}", but the content focuses on software / finance without any athletic or fitness element.`,
          titleValue: input.category || 'Fitness & Sports',
          thumbnailValue: 'Software / Non-Sports Topic',
          confidence: 'medium',
        });
      }
    }
  }

  // Check structured extraction fields to register any unmapped conflicts
  if (reliable && extraction.numbersAndQuantities?.hasConflict) {
    const titleVal = Array.isArray(extraction.numbersAndQuantities.titleNumbers)
      ? extraction.numbersAndQuantities.titleNumbers.join(', ')
      : 'Title quantity';
    const thumbVal = Array.isArray(extraction.numbersAndQuantities.thumbnailNumbers)
      ? extraction.numbersAndQuantities.thumbnailNumbers.join(', ')
      : 'Thumbnail quantity';
    if (qaValuesDiffer('numeric_conflict', titleVal, thumbVal) && !contradictions.some((c) => c.type === 'numeric_conflict')) {
      contradictions.push({
        type: 'numeric_conflict',
        severity: 'critical',
        description: `Direct numeric conflict detected: Title specifies "${titleVal}" while thumbnail displays "${thumbVal}".`,
        titleValue: titleVal,
        thumbnailValue: thumbVal,
        confidence: 'medium',
      });
    }
  }

  if (reliable && extraction.brands?.hasConflict) {
    const titleVal = Array.isArray(extraction.brands.titleBrands) ? extraction.brands.titleBrands.join(', ') : '';
    const thumbVal = Array.isArray(extraction.brands.thumbnailBrands) ? extraction.brands.thumbnailBrands.join(', ') : '';
    if (qaValuesDiffer('brand_conflict', titleVal, thumbVal) && !contradictions.some((c) => c.type === 'brand_conflict')) {
      contradictions.push({
        type: 'brand_conflict',
        severity: 'critical',
        description: `Brand contradiction: Title promises "${titleVal}" but thumbnail depicts "${thumbVal}".`,
        titleValue: titleVal,
        thumbnailValue: thumbVal,
        confidence: 'medium',
      });
    }
  }

  if (reliable && extraction.productModels?.hasConflict) {
    const titleVal = Array.isArray(extraction.productModels.titleModels) ? extraction.productModels.titleModels.join(', ') : '';
    const thumbVal = Array.isArray(extraction.productModels.thumbnailModels) ? extraction.productModels.thumbnailModels.join(', ') : '';
    if (qaValuesDiffer('model_conflict', titleVal, thumbVal) && !contradictions.some((c) => c.type === 'model_conflict')) {
      contradictions.push({
        type: 'model_conflict',
        severity: 'critical',
        description: `Model contradiction: Title specifies "${titleVal}" but thumbnail depicts "${thumbVal}".`,
        titleValue: titleVal,
        thumbnailValue: thumbVal,
        confidence: 'medium',
      });
    }
  }

  if (reliable && extraction.emotionalTone?.isOpposite &&
      pair(extraction.emotionalTone.titleTone, extraction.emotionalTone.thumbnailTone)) {
    const titleVal = extraction.emotionalTone.titleTone || 'Title emotion';
    const thumbVal = extraction.emotionalTone.thumbnailTone || 'Thumbnail emotion';
    if (!contradictions.some((c) => c.type === 'emotional_conflict')) {
      contradictions.push({
        type: 'emotional_conflict',
        severity: 'major',
        description: `Polar emotional conflict: Title sets "${titleVal}" tone but thumbnail depicts polar opposite "${thumbVal}".`,
        titleValue: titleVal,
        thumbnailValue: thumbVal,
        confidence: 'medium',
      });
    }
  }

  if (reliable && extraction.importantAdjectives?.thumbnailPolarity === 'opposite' && extraction.importantAdjectives.titleAdjectives?.some((v:string) => v.trim())) {
    const titleVal = Array.isArray(extraction.importantAdjectives.titleAdjectives)
      ? extraction.importantAdjectives.titleAdjectives.join(', ')
      : 'Title premise';
    if (!contradictions.some((c) => c.type === 'adjective_polarity_conflict')) {
      contradictions.push({
        type: 'adjective_polarity_conflict',
        severity: 'major',
        description: `Semantic polarity mismatch: Thumbnail visual properties conflict with title premise "${titleVal}".`,
        titleValue: titleVal,
        thumbnailValue: 'Opposite semantic property',
        confidence: 'medium',
      });
    }
  }

  if (reliable && extraction.namedPeople?.verificationStatus === 'mismatch' &&
      extraction.namedPeople.identificationConfidence === 'high' &&
      pair(extraction.namedPeople.titlePeople?.join(', '),extraction.namedPeople.thumbnailPeople?.join(', '))) {
    const titleVal = Array.isArray(extraction.namedPeople.titlePeople) ? extraction.namedPeople.titlePeople.join(', ') : 'Promised person';
    const thumbVal = Array.isArray(extraction.namedPeople.thumbnailPeople) ? extraction.namedPeople.thumbnailPeople.join(', ') : 'Visible person';
    if (!contradictions.some((c) => c.type === 'person_mismatch')) {
      contradictions.push({
        type: 'person_mismatch',
        severity: 'critical',
        description: `Confirmed person mismatch: The person visible or labeled ("${thumbVal}") is inconsistent with the person promised in the title ("${titleVal}").`,
        titleValue: titleVal,
        thumbnailValue: thumbVal,
        confidence: 'medium',
      });
    }
  }

  if (reliable && extraction.ocrText?.some((text: string) => text.trim()) && extraction.detectedLanguage?.hasMismatch &&
      pair(extraction.detectedLanguage.titleLanguage, extraction.detectedLanguage.thumbnailTextLanguage)) {
    if (!contradictions.some((c) => c.type === 'language_mismatch')) {
      contradictions.push({
        type: 'language_mismatch',
        severity: 'major',
        description: `Language mismatch: Thumbnail text language (${extraction.detectedLanguage.thumbnailTextLanguage || 'foreign'}) creates an unnecessary barrier for target audience (${extraction.detectedLanguage.targetAudienceLanguage || 'primary language'}).`,
        titleValue: extraction.detectedLanguage.titleLanguage || 'Audience Language',
        thumbnailValue: extraction.detectedLanguage.thumbnailTextLanguage || 'Foreign Text',
        confidence: 'medium',
      });
    }
  }

  // Check if unverified person note needs cautious phrasing
  if (extraction.namedPeople && extraction.namedPeople.verificationStatus === 'unverified') {
    const titlePeople = extraction.namedPeople.titlePeople || [];
    const nameStr = titlePeople.length > 0 ? titlePeople[0] : 'the promised person';
    if (!extraction.namedPeople.notes) {
      extraction.namedPeople.notes = `The person shown cannot be confidently verified as ${nameStr}. Identity is grounded only in visible evidence without automated facial recognition.`;
    }
  }

  // Determine Deterministic Caps & Scoring Penalties
  let alignmentCap = 100;
  let overallCap = 100;
  let capReason: string | null = null;
  let hasDirectContradiction = false;

  function constrain(alignment: number, overall: number, reason: string) {
    if (overall < overallCap || (overall === overallCap && alignment < alignmentCap)) capReason = reason;
    alignmentCap = Math.min(alignmentCap, alignment);
    overallCap = Math.min(overallCap, overall);
    hasDirectContradiction = true;
  }

  const scoringRules = new Set<string>();
  for (const c of contradictions) {
    if (c.type === 'topic_mismatch') {
      constrain(15, 35, 'Completely unrelated topic: Thumbnail imagery has no plausible connection to the title premise.');
    } else if (c.type === 'brand_conflict') {
      constrain(15, 40, `Direct brand contradiction: Title promises "${c.titleValue}" but thumbnail shows "${c.thumbnailValue}".`);
    } else if (c.type === 'model_conflict') {
      constrain(15, 40, `Direct model contradiction: Title specifies "${c.titleValue}" but thumbnail shows "${c.thumbnailValue}".`);
    } else if (c.type === 'person_mismatch') {
      constrain(15, 40, `Confirmed person mismatch: Visible person or label is inconsistent with "${c.titleValue}".`);
    } else if (c.type === 'numeric_conflict') {
      constrain(20, 40, `Direct numeric contradiction: Title states "${c.titleValue}" while thumbnail explicitly displays "${c.thumbnailValue}".`);
    } else if (c.type === 'emotional_conflict') {
      constrain(20, 40, `Strong emotional contradiction: Title tone ("${c.titleValue}") directly opposes thumbnail expression ("${c.thumbnailValue}").`);
    } else if (c.type === 'adjective_polarity_conflict') {
      constrain(20, 40, `Semantic polarity conflict: Visual properties contradict key premise "${c.titleValue}".`);
    } else if (c.type === 'category_mismatch') {
      constrain(20, 42, `Video Category Mismatch: Tagged as "${c.titleValue}" but content and visuals reflect "${c.thumbnailValue}". Visual expectations for "${c.titleValue}" are not met.`);
    } else if (c.type === 'audience_mismatch') {
      curiosity = Math.min(curiosity, 45);
      titleThumbnailAlignment = Math.min(titleThumbnailAlignment, 45);
      if (!capReason) {
        capReason = `Target Audience Mismatch: Thumbnail visual framing fails to appeal to "${c.titleValue}".`;
      }
    } else if (c.type === 'language_mismatch') {
      // Meaningful readability and alignment penalty for stated audience
      readability = Math.min(readability, 50);
      titleThumbnailAlignment = Math.min(titleThumbnailAlignment, 50);
      if (!capReason) {
        capReason = 'Language mismatch: Thumbnail text creates an unnecessary barrier for the target audience.';
      }
    } else continue;
    scoringRules.add(c.type);
  }

  // Apply alignment cap
  if (alignmentCap < 100) {
    titleThumbnailAlignment = Math.min(titleThumbnailAlignment, alignmentCap);
  }

  // Calculate weighted score strictly from displayed sub-scores:
  // 20% visualImpact + 15% readability + 20% curiosity + 15% clarity + 30% titleThumbnailAlignment
  const rawWeightedScore = weightedBase({
    visualImpact,
    readability,
    curiosity,
    clarity,
    titleThumbnailAlignment,
  });

  // Apply hard overall conflict cap
  let overallScore = Math.round(rawWeightedScore);
  let isCapped = false;
  let appliedCap: number | null = null;

  if (overallCap < 100 && rawWeightedScore > overallCap) {
    overallScore = overallCap;
    isCapped = true;
    appliedCap = overallCap;
  }

  // Enforce label and category consistency:
  // A direct contradiction must NEVER receive labels such as "Strong Alignment" or "Complementary Synergy".
  if (hasDirectContradiction) {
    alignmentDetails.verdict = 'CONTRADICTORY_OR_UNRELATED';
    alignmentDetails.relationshipType = contradictions.some((c) => c.type === 'topic_mismatch')
      ? 'UNRELATED'
      : 'DIRECT_CONTRADICTION';
    alignmentDetails.alignmentScore = titleThumbnailAlignment;

    // Report the binding rule, never an intermediate total computed from missing inputs.
    alignmentDetails.alignmentExplanation = `Direct contradiction detected: ${capReason}`;
    delete alignmentDetails.alignmentRecommendation;
  } else {
    // Harmonize verdict with calculated alignment score
    const normalized = normalizeAlignmentVerdict(alignmentDetails.verdict, titleThumbnailAlignment);
    // Do not let a contradictory prose label change a score after weighting.
    const label = normalized.score === titleThumbnailAlignment ? normalized :
      normalizeAlignmentVerdict(titleThumbnailAlignment >= 90 ? 'PERFECT' :
        titleThumbnailAlignment >= 75 ? 'STRONG' : titleThumbnailAlignment <= 50 ? 'WEAK' : '', titleThumbnailAlignment);
    if (normalized.score !== titleThumbnailAlignment && alignmentDetails.verdict) {
      delete alignmentDetails.alignmentExplanation;
      delete alignmentDetails.alignmentRecommendation;
    }
    alignmentDetails.verdict = label.verdict;
    alignmentDetails.relationshipType = label.relationshipType;
    alignmentDetails.alignmentScore = titleThumbnailAlignment;
  }

  // Alignment warning determination
  let alignmentWarning: string | null = null;
  if (hasDirectContradiction) {
    alignmentWarning = capReason || 'Direct contradiction between title promise and thumbnail imagery detected.';
  } else if (titleThumbnailAlignment < 40) {
    alignmentWarning = alignmentDetails.alignmentExplanation || 'Severe semantic disconnect between title and thumbnail.';
  } else if (titleThumbnailAlignment < 60) {
    alignmentWarning = alignmentDetails.alignmentExplanation || 'Noticeable semantic gap between title and visual imagery.';
  }

  const ctrGrade = calculateCtrGrade(overallScore);

  return {
    visualImpact,
    readability,
    curiosity,
    clarity,
    titleThumbnailAlignment,
    overallScore,
    rawWeightedScore,
    hasDirectContradiction,
    scoringRuleCount: scoringRules.size,
    scoringRules: [...scoringRules],
    isCapped,
    appliedCap,
    capReason,
    alignmentWarning,
    contradictions,
    structuredExtraction: extraction,
    alignmentDetails,
    ctrGrade,
  };
}

export function normalizeAlignmentVerdict(
  verdict: string | undefined,
  score: number | undefined
): { verdict: string; relationshipType: string; score: number } {
  const v = String(verdict || '').toUpperCase();
  let normalizedScore = normalizeCategoryScore(score, 75);
  let relationshipType = 'REPRESENTATIVE_MOMENT';
  let cleanVerdict = 'STRONG_MATCH';

  if (v.includes('CONTRADICTORY') || v.includes('UNRELATED')) {
    cleanVerdict = 'CONTRADICTORY_OR_UNRELATED';
    relationshipType = v.includes('CONTRADICTORY') ? 'DIRECT_CONTRADICTION' : 'UNRELATED';
    normalizedScore = Math.min(normalizedScore, 25);
  } else if (v.includes('WEAK') || v.includes('ABSTRACT')) {
    cleanVerdict = 'WEAK_OR_ABSTRACT';
    relationshipType = 'UNRELATED';
    normalizedScore = Math.max(26, Math.min(normalizedScore, 50));
  } else if (v.includes('REPRESENTATIVE') || v.includes('MOMENT')) {
    cleanVerdict = 'REPRESENTATIVE_MOMENT';
    relationshipType = 'REPRESENTATIVE_MOMENT';
    normalizedScore = Math.max(70, Math.min(normalizedScore, 89));
  } else if (v.includes('COMPLEMENTARY')) {
    cleanVerdict = 'COMPLEMENTARY_PAIR';
    relationshipType = 'COMPLEMENTARY_PAIR';
    normalizedScore = Math.max(78, Math.min(normalizedScore, 95));
  } else if (v.includes('PERFECT')) {
    cleanVerdict = 'PERFECT_MATCH';
    relationshipType = 'DIRECT_REINFORCEMENT';
    normalizedScore = Math.max(90, Math.min(normalizedScore, 100));
  } else if (v.includes('STRONG')) {
    cleanVerdict = 'STRONG_MATCH';
    relationshipType = 'DIRECT_REINFORCEMENT';
    normalizedScore = Math.max(75, Math.min(normalizedScore, 89));
  } else {
    cleanVerdict = 'MODERATE_ALIGNMENT';
    relationshipType = 'REPRESENTATIVE_MOMENT';
    normalizedScore = Math.max(51, Math.min(normalizedScore, 74));
  }

  return { verdict: cleanVerdict, relationshipType, score: normalizedScore };
}

// Match the hotfix for both Vercel and standalone production servers.
// Enabling AI still requires shared reservations and provider spending controls.
function isProductionRuntime(): boolean {
  return process.env.VERCEL_ENV === 'production' ||
    (process.env.NODE_ENV === 'production' &&
      !(process.env.VERCEL === '1' && process.env.VERCEL_ENV === 'preview'));
}

function productionAiClosed(): boolean {
  return isProductionRuntime() && process.env.PRODUCTION_AI_ENABLED !== 'true';
}

function rejectDisabledProductionAi(res: any) {
  return res.status(503).json({
    success: false, code: 'ai_disabled',
    error: 'AI analysis and concept generation are temporarily unavailable. Please try again later.',
  });
}

// Protected QA branch only. Isolated instances do not share this counter.
const QA_ATTEMPTS = 5;
function isProtectedQaPreview() {
  return process.env.VERCEL === '1' && process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'feature/thumbnail-qa-revision';
}

function reserveQaAttempt(): QuotaReservation {
  const resetTime = getNextMidnightUtc();
  const record = rateLimitStore.reserve('qa:model-attempts', QA_ATTEMPTS, resetTime);
  return record ? { state: 'reserved', get count() { return record.count; }, resetTime } : { state: 'exhausted', resetTime };
}

function distributedQuotaRequired(): boolean {
  return isProductionRuntime() || process.env.VERCEL_ENV === 'preview' ||
    (process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'development');
}

async function reserveDailyQuota(key: string, limit: number): Promise<QuotaReservation> {
  if (isProtectedQaPreview()) return reserveQaAttempt();
  if (distributedQuotaRequired()) {
    if (key.startsWith('ip:unknown-ip:')) return { state: 'unavailable', reason: 'ip_unavailable' };
    return reserveUpstashQuota(key, limit);
  }
  const resetTime = getNextMidnightUtc();
  const record = rateLimitStore.reserve(key, limit, resetTime);
  return record ? { state: 'reserved', ...record } : { state: 'exhausted', resetTime };
}

class FallbackQuotaError extends Error {
  constructor(readonly reservation: Exclude<QuotaReservation, { state: 'reserved' }>, readonly limit: number) {
    super('Fallback quota reservation failed');
  }
}

function fallbackReservation(key: string, limit: number) {
  if (!distributedQuotaRequired()) return undefined;
  return async () => {
    const result = isProtectedQaPreview()
      ? reserveQaAttempt()
      : await reserveUpstashQuota(key, limit, 'fallback');
    if (result.state !== 'reserved') throw new FallbackQuotaError(result, limit);
  };
}

function rejectQuota(req: any, res: any, reservation: Exclude<QuotaReservation, { state: 'reserved' }>, limit: number) {
  if (reservation.state === 'unavailable') {
    const header = process.env.VERCEL === '1' ? req.headers?.['x-vercel-id'] : undefined;
    const requestId = typeof header === 'string' &&
      /^(?:[a-z]{3}\d::?){1,4}[a-z0-9]{3,12}-\d{10,16}-[a-f0-9]{6,24}$/i.test(header)
      ? header : undefined;
    console.warn(JSON.stringify({ reason: reservation.reason, requestId, upstreamStatus: reservation.upstreamStatus }));
    return res.status(503).json({ success: false, code: 'budget_unavailable', error: 'AI requests are temporarily unavailable. Please try again later.' });
  }
  const retryAfter = Math.max(1, Math.ceil((reservation.resetTime - Date.now()) / 1000));
  res.setHeader('Retry-After', String(retryAfter));
  if (reservation.scope === 'project') return res.status(429).json({
    success: false, error: 'Daily service capacity reached. Please try again after midnight UTC.', retryAfterSeconds: retryAfter,
  });
  return res.status(429).json({
    success: false, ...(isProtectedQaPreview() ? { code: 'preview_limit' } : {}), error: 'Daily quota reached. Quota resets at midnight UTC.',
    retryAfter, retryAfterSeconds: retryAfter,
    quota: { remaining: 0, limit, resetAt: new Date(reservation.resetTime).toISOString() },
  });
}

export function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is missing on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      retryOptions: { attempts: 1 },
    },
  });
}

export interface GenAIFallbackOptions {
  requestId?: string;
  reserveFallback?: () => Promise<void>;
  systemInstruction?: string;
  contents: GenerateContentParameters['contents'];
  responseSchema?: Schema;
  responseMimeType?: string;
}

export async function generateContentWithFallback(
  ai: GoogleGenAI,
  options: GenAIFallbackOptions,
  operationName: string,
  signal = AbortSignal.timeout(25_000),
): Promise<string> {
  const candidateModels: Array<{ model: string; thinkingBudget?: number }> = [
    { model: 'gemini-3.1-flash-lite', thinkingBudget: undefined },
    { model: 'gemini-flash-latest', thinkingBudget: undefined },
  ];

  let lastError: unknown;
  let useBaseSchema = false;
  const analysis = operationName === 'analyze-thumbnail';

  for (let i = 0; i < candidateModels.length; i++) {
    signal.throwIfAborted();
    if (i > 0) await options.reserveFallback?.();
    signal.throwIfAborted();
    const { model, thinkingBudget } = candidateModels[i];
    const started = Date.now();
    let usage: ReturnType<typeof usageSummary> | undefined;
    const config: GenerateContentConfig = { abortSignal: signal, maxOutputTokens: 12_288 };
    try {
      if (options.systemInstruction) {
        config.systemInstruction = options.systemInstruction;
      }
      if (options.responseMimeType) {
        config.responseMimeType = options.responseMimeType;
      }
      if (options.responseSchema) {
        config.responseSchema = options.responseSchema;
        if (useBaseSchema) {
          // Only an explicit provider schema rejection permits this narrower retry.
          // Keep the full validator and do not synthesize missing optional regions.
          config.responseSchema = analysisSchema(true);
        }
      }
      if (thinkingBudget !== undefined) {
        config.thinkingConfig = { thinkingBudget };
      }

      const response = await ai.models.generateContent({
        model,
        contents: options.contents,
        config,
      });

      signal.throwIfAborted();
      if (analysis) usage = usageSummary(response,model);
      if (response.promptFeedback?.blockReason ||
          ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(response.candidates?.[0]?.finishReason ?? '')) {
        throw new ResponseFailure('GEMINI_SAFETY_BLOCKED');
      }
      const finish = response.candidates?.[0]?.finishReason;
      if (finish && finish !== 'STOP') {
        throw new ResponseFailure(finish === 'MAX_TOKENS' ? 'GEMINI_TRUNCATED' : 'GEMINI_INCOMPLETE');
      }
      const text = response.text?.trim();
      if (!text) throw new ResponseFailure('GEMINI_EMPTY_RESPONSE');
      if (analysis && (i > 0 || isProtectedQaPreview())) console.info(JSON.stringify({
        operation: 'analyze-thumbnail', requestId: options.requestId, stage: 'gemini_response', model, ...usage, attempt: i + 1, fallbackUsed: i > 0,
        schemaVersion: useBaseSchema ? 'v6-core' : 'v6', durationMs: Date.now() - started,
      }));
      return text;
    } catch (err) {
      lastError = signal.aborted ? signal.reason : err;
      const failure = geminiFailure(lastError);
      const canRetry = !signal.aborted && i + 1 < candidateModels.length;
      const narrow = canRetry && analysis && failure.errorCode === 'GEMINI_SCHEMA_REJECTED' &&
        !!options.responseSchema?.properties?.visualAssessments;
      const retry = canRetry && ['GEMINI_MODEL_NOT_FOUND', 'GEMINI_NETWORK_ERROR',
        'GEMINI_SERVICE_UNAVAILABLE', 'GEMINI_RATE_LIMITED', 'GEMINI_EMPTY_RESPONSE'].includes(failure.errorCode);
      console.warn(JSON.stringify({
        requestId: options.requestId, operation: analysis ? 'analyze-thumbnail' : 'generate-thumbnail-concept',
        stage: err instanceof ResponseFailure ? 'gemini_response' : 'gemini_request',
        model, attempt: i + 1, ...usage, ...failure, durationMs: Date.now() - started,
        schemaVersion: analysis ? (useBaseSchema ? 'v6-core' : 'v6') : 'concept',
        schemaBytes: config.responseSchema ? Buffer.byteLength(JSON.stringify(config.responseSchema)) : undefined,
        fallback: narrow ? 'base_schema' : retry ? 'next_model' : 'none',
      }));
      if (!narrow && !retry) throw lastError;
      useBaseSchema = narrow;
      if (retry) await new Promise(resolve => setTimeout(resolve, 350));
    }
  }

  throw lastError;
}

export function parseAnalyzeModelResponse(resultText: string, schema?: Parameters<typeof validModelObject>[1], requestId?: string) {
  try {
    if (!modelResponseFitsBudget(resultText)) throw new Error('Model response exceeded limits');
    const data = cleanAndParseJson(resultText);
    // A null optional rating means abstention. Keep the other independent observations.
    for (const field of ['visualImpact','readability','clarity','curiosity','titleThumbnailAlignment']) {
      if (data?.[field] === null) delete data[field];
    }
    if (!validModelObject(data, schema) ||
        (data.perceptionAnalysis?.visualScanpath !== undefined &&
          (!Array.isArray(data.perceptionAnalysis.visualScanpath) ||
            data.perceptionAnalysis.visualScanpath.some((entry: unknown) => typeof entry !== 'string')))) {
      throw new Error('Invalid model response');
    }
    return { ok: true as const, data };
  } catch (err) {
    console.error(JSON.stringify({ operation: 'analyze-thumbnail', stage: 'response_validation', requestId,
      errorCode: err instanceof SyntaxError ? 'GEMINI_INVALID_JSON' : 'GEMINI_RESPONSE_VALIDATION_FAILED' }));
    return {
      ok: false as const,
      body: {
        success: false,
        error: 'Bad Gateway: Received invalid response structure from AI model. Please retry.',
      },
    };
  }
}

export function normalizeRevisionPlan(modelPlan: any) {
  const revisionPlan = { ...modelPlan, executiveSummary: sanitizeString(modelPlan?.executiveSummary || '', 400) };
  for (const key of ['addDirectives', 'removeDirectives', 'adjustDirectives']) {
    const directives = modelPlan?.[key];
    revisionPlan[key] = Array.isArray(directives) ? directives
      .filter(d => d?.targetElement?.trim() && d.instruction?.trim())
      .slice(0, 4).map(d => ({
        targetElement: sanitizeString(d.targetElement, 100),
        instruction: sanitizeString(d.instruction, 300),
        ...(key === 'addDirectives' ? { suggestedText: sanitizeString(d.suggestedText || '', 50) } : {}),
        placement: sanitizeString(d.placement || '', 100),
        impactReason: sanitizeString(d.impactReason || '', 250),
      })) : [];
  }

  return revisionPlan;
}

// ============================================================================
// HANDLER 1: /api/analyze-thumbnail
// ============================================================================
export async function handleAnalyzeThumbnailRequest(req: any, res: any) {
  if (handleCors(req, res)) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  if (productionAiClosed()) return rejectDisabledProductionAi(res);

  let staged: Awaited<ReturnType<typeof runTwoStage>> | undefined;
  let streaming = false;
  const cancel = new AbortController();
  const disconnect = () => { if (!res.writableEnded) cancel.abort(); };
  let quota: () => {remaining:number;limit:number;resetAt:string};
  const deliver = (data:object) => {
    if (cancel.signal.aborted) return;
    const payload = {success:true,data,quota:quota()};
    if (streaming) return res.end(JSON.stringify(payload)+'\n');
    return res.status(200).json(payload);
  };
  const partial = (reason:string) => {
    if (!staged) return;
    if (!staged.reason) staged.finish('partial',{reason});
    return deliver({engineVersion:7.1,reportVersion:2,...staged.critique,analysisCompletion:'partial',partialReason:reason,
      qaFindings:[],qaFindingsUnavailable:true,visualAssessments:[],locatedCategories:0,
      coverage:{core:0,visual:0,missingVisual:VISUAL_KEYS}});
  };
  try {
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    const authResult = await verifyAuthHeader(authHeader);
    if (authResult.error) {
      return res.status(authResult.status ?? 401).json({ success: false, code: authResult.status === 503 ? 'auth_unavailable' : 'session_expired', error: authResult.error });
    }

    const user = authResult.user;
    const endpointPath = '/api/analyze-thumbnail';
    const limits = TIER_LIMITS[endpointPath];

    let key: string;
    let allowedLimit: number;

    if (user && user.id) {
      key = `user:${user.id}:${endpointPath}`;
      allowedLimit = user.tier === 'pro' ? limits.pro : limits.free;
    } else {
      const clientIp = getClientIp(req);
      key = `ip:${clientIp}:${endpointPath}`;
      allowedLimit = limits.unauthenticated;
    }

    let body: any;
    try {
      body = await parseBody(req);
    } catch (error) {
      if (error instanceof RequestBodyError) {
        return res.status(error.status).json({ success: false, error: error.message });
      }
      return res.status(400).json({ success: false, error: 'Invalid JSON body in request.' });
    }

    const rawTitle = sanitizeString(body.videoTitle, 300);
    const rawTopic = sanitizeString(body.videoTopic, 2000);
    const rawContext = sanitizeString(body.videoContext, 4000);
    const rawAudience = sanitizeString(body.targetAudience, 200);
    const rawCategory = sanitizeString(body.category, 200);
    const rawImage = body.imageBase64;

    if (!rawTitle || !rawTopic) {
      return res.status(400).json({ success: false, error: 'Video title and topic are required.' });
    }

    // Prompt injection safety checks
    const titleCheck = sanitizeForPrompt(rawTitle);
    const topicCheck = sanitizeForPrompt(rawTopic);
    const contextCheck = sanitizeForPrompt(rawContext);
    const audienceCheck = sanitizeForPrompt(rawAudience);
    const categoryCheck = sanitizeForPrompt(rawCategory);

    if (!titleCheck.isValid || !topicCheck.isValid || !audienceCheck.isValid || !categoryCheck.isValid || !contextCheck.isValid) {
      return res.status(400).json({
        success: false,
        error: 'Invalid input detected: Disallowed instructions or keywords found in your request.',
      });
    }

    const videoTitle = titleCheck.sanitized;
    const videoTopic = topicCheck.sanitized;
    const videoContext = contextCheck.sanitized;
    const targetAudience = audienceCheck.sanitized;
    const category = categoryCheck.sanitized;

    const parsedImage = rawImage ? validateAndParseBase64Image(rawImage) : null;
    if (rawImage && !parsedImage) {
      return res.status(400).json({
        success: false,
        code: 'invalid_image', error: 'Invalid thumbnail image. Please upload a valid JPEG, PNG, or WEBP file.',
      });
    }

    if (req.aborted || res.destroyed) return;
    // Validate local configuration before consuming quota. The SDK sends nothing until generation.
    const ai = getGenAIClient();
    if (isProtectedQaPreview()) allowedLimit = QA_ATTEMPTS;
    const record = await reserveDailyQuota(key, allowedLimit);
    if (record.state !== 'reserved') return rejectQuota(req, res, record, allowedLimit);

    const edgeId = process.env.VERCEL === '1' ? req.headers?.['x-vercel-id'] : undefined;
    const requestId = typeof edgeId === 'string' && /^(?:[a-z]{3}\d::?){0,4}[a-z0-9]{3,12}-\d{10,16}-[a-f0-9]{6,24}$/i.test(edgeId)
      ? edgeId : undefined;
    quota = () => ({remaining:Math.max(0, allowedLimit-record.count),limit:allowedLimit,
      resetAt:new Date(record.resetTime).toISOString()});
    const schema = validationSchema;
    let parsedData: ReturnType<typeof cleanAndParseJson>;
    // The new QA client negotiates a progressive report. Legacy JSON clients,
    // metadata-only requests and Production retain their V6 contract.
    if (parsedImage && isProtectedQaPreview() && req.headers?.accept?.includes('application/x-ndjson')) {
      req.once?.('aborted', disconnect);
      res.once?.('close', disconnect);
      staged = await runTwoStage(ai,{
        image:parsedImage,context:{videoTitle,videoTopic,videoContext,targetAudience,category},
        language:body.language==='tr'?'Turkish':'English',
      },{
        signal:cancel.signal, requestId:requestId??randomUUID(),
        reserveSecond:async()=>reserveQaAttempt().state==='reserved',
        onCritique:critique=>{
          res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');
          res.setHeader('Cache-Control','no-store');
          streaming=true;
          res.write(JSON.stringify({stage:'structure',...critique})+'\n');
        },
      });
      if(!staged.raw) return partial(staged.reason??'invalid_structure');
      parsedData=projectStructure(staged.raw);
      if(!parsedData) return partial('invalid_structure');
    } else {
      const parts: Part[] = [];
      let userPrompt: string;

      if (parsedImage) {
        parts.push({
          inlineData: {
            mimeType: parsedImage.mimeType,
            data: parsedImage.data,
          },
        });
        userPrompt = 'Inspect the image before comparing the metadata. Report only supported assessments and edits.';
      } else {
        userPrompt = 'No image. Give a brief based on the metadata only. Do not invent observations or ratings.';
      }

      parts.push({ text: userPrompt }, { text: JSON.stringify({ videoTitle, videoTopic, videoContext, targetAudience, category }) });

      const analysisOptions = {
        requestId,
        reserveFallback: fallbackReservation(key, allowedLimit),
        systemInstruction: systemInstruction + visualInstruction,
        contents: { parts },
        responseMimeType: 'application/json',
      };
      const requestSchema = analysisSchema();
      const resultText = await generateContentWithFallback(ai, {
        ...analysisOptions, responseSchema: requestSchema,
      }, 'analyze-thumbnail');

      const parsed = parseAnalyzeModelResponse(resultText, validationSchema, requestId);
      if (parsed.ok === false) return res.status(502).json(parsed.body);
      parsedData=parsed.data;
    }
    // Only admit analysis fields. The model does not control application state or history.
    const aliasesFromLegacy = new Set(['visualHierarchyScore', 'readabilityScore', 'emotionScore',
      'focalPointScore', 'titleSynergyScore']);
    for (const field of Object.keys(parsedData)) {
      if (!Object.hasOwn(schema.properties, field) && !aliasesFromLegacy.has(field)) delete parsedData[field];
    }
    const regionRejections = regionRejectionCounts();
    const categoryChecks = categoryDiagnostics();
    const evidenceChecks = evidenceDiagnostics();
    const index = evidenceIndex(parsedImage ? parsedData.structuredExtraction : undefined);
    parsedData.reportVersion = 2;
    parsedData.engineVersion = staged ? 7.1 : 6;
    const cue = parsedData.curiosityEvidenceId
      ? resolveReferences([parsedData.curiosityEvidenceId], index.entries, evidenceChecks, false).items[0]
      : undefined;
    if (cue) {
      parsedData.curiosityEvidenceId = cue.id;
      if (parsedData.curiosityReason) parsedData.curiosityReason = resolveProse(parsedData.curiosityReason, [cue]);
    }
    if (!parsedImage || !cue || Number(cue.id.slice(1)) >= 16 || cue.confidence === 'low' || !parsedData.curiosityReason?.trim() ||
        parsedData.curiosityReason.length > VISUAL_LIMITS.description) {
      delete parsedData.curiosityReason;
      delete parsedData.curiosityEvidenceId;
    }
    const visualRows = Array.isArray(parsedData.visualAssessments) ? parsedData.visualAssessments : [];
    const receivedRegions = Array.isArray(parsedData.visualRegions) ? parsedData.visualRegions.length :
      visualRows.reduce((total: number, row: any) => total + (Array.isArray(row?.boxes) ? row.boxes.length : 0), 0);
    if (!parsedImage) regionRejections.EVIDENCE_MISMATCH = receivedRegions;
    parsedData.visualAssessments = parsedImage ? readVisualAssessments(
      visualRows, parsedData.structuredExtraction, parsedData.visualRegions, regionRejections, categoryChecks, evidenceChecks, index,
    ) : [];
    if (staged) mapScores(parsedData,visualRows,parsedData.visualAssessments);
    const referenced = new Set(parsedData.visualAssessments.flatMap((r: VisualAssessment) =>
      r.evidence ? r.evidenceIds ?? [] : []));
    if (parsedData.curiosityEvidenceId) referenced.add(parsedData.curiosityEvidenceId);
    if (referenced.size) parsedData.visualEvidence = [...index.entries.values()].filter(e => referenced.has(e.id));
    delete parsedData.visualRegions;
    // ========================================================================
    // TRANSPARENT DETERMINISTIC HEURISTIC SCORING & CONTRADICTION ENGINE
    // ========================================================================
    const rawVisual = parsedData.visualImpact ?? parsedData.visualHierarchyScore;
    const rawReadability = parsedData.readability ?? parsedData.readabilityScore;
    const rawCuriosity = parsedData.curiosity ?? parsedData.emotionScore;
    const rawClarity = parsedData.clarity ?? parsedData.focalPointScore;
    const rawAlignment =
      parsedData.titleThumbnailAlignment ??
      parsedData.alignmentDetails?.alignmentScore ??
      parsedData.titleSynergyScore;

    // The structured schema specifies 0–100. A small score is not evidence of a different scale.
    const inputs = { visualImpact: rawVisual, readability: rawReadability, curiosity: rawCuriosity,
      clarity: rawClarity, titleThumbnailAlignment: rawAlignment };
    const fields: Record<string, string> = {
      attention: 'visualImpact', readability: 'readability', visualFocus: 'clarity', titleMatch: 'titleThumbnailAlignment',
    };
    const missing = new Set(Object.entries(inputs).filter(([,v]) => !Number.isFinite(v) || v < 0 || v > 100).map(([k]) => k));
    // A rejected optional evidence quote suppresses an overlay, not a separate
    // root score. Respect explicit abstentions and never fill a missing score.
    for (const review of parsedData.visualAssessments) {
      const field = fields[review.category];
      const row = visualRows.find((item: any) => visualCategory(item?.category) === review.category);
      if (!field || review.status === 'no_text') continue;
      if (row?.status === 'not_applicable' || row?.status === 'insufficient') missing.add(field);
    }
    parsedData.missingScores = [...missing];
    delete parsedData.defaultedScores;
    // Internal placeholders only. Never publish a score, grade or breakdown based on them.
    const initialVisual = normalizeCategoryScore(rawVisual, 0);
    const initialReadability = normalizeCategoryScore(rawReadability, 0);
    const initialCuriosity = normalizeCategoryScore(rawCuriosity, 0);
    const initialClarity = normalizeCategoryScore(rawClarity, 0);
    const initialAlignment = normalizeCategoryScore(rawAlignment, 0);

    // Require both the supplied title and extracted OCR to support a quantity
    // before either the scoring engine or the QA adapter can act on a number.
    const extraction = parsedData.structuredExtraction;
    screenComparisons(parsedData, category, targetAudience, videoTitle);
    if (extraction) {
      const lines: string[] = extraction.ocrText ?? [];
      const supported = (title: unknown, thumbnail: unknown) =>
        typeof title === 'string' && typeof thumbnail === 'string' &&
        mentionsQuantity(videoTitle, title) && compatibleQuantityContext(videoTitle, lines, title, thumbnail) &&
        lines.some(line => mentionsQuantity(line, thumbnail));
      if(staged && extraction.confidenceLevel==='high'){
        const conflict=explicitListConflict(videoTitle,lines);
        if(conflict) extraction.numbersAndQuantities=conflict;
      }
      const numbers = extraction.numbersAndQuantities;
      if (numbers?.hasConflict && !supported(numbers.titleNumbers?.join(', '), numbers.thumbnailNumbers?.join(', '))) {
        numbers.hasConflict = false;
      }
      if (Array.isArray(parsedData.contradictions)) {
        parsedData.contradictions = parsedData.contradictions.filter((item: any) =>
          item.type !== 'numeric_conflict' || supported(item.titleValue, item.thumbnailValue));
      }
    }
    filterProductEvidence(parsedData, videoTitle);
    if (!hasAnalysisObservation(parsedData)) {
      if (staged) return partial('insufficient_observations');
      console.error(JSON.stringify({ operation: 'analyze-thumbnail', requestId, stage: 'insufficient_observations',
        errorCode: 'GEMINI_RESPONSE_VALIDATION_FAILED' }));
      return res.status(502).json({ success: false, code: 'insufficient_observations',
        error: 'The model returned too little evidence to assess this thumbnail. Please try again.' });
    }

    const modelContradictions = parsedData.contradictions;
    const legacyContradictions = Array.isArray(modelContradictions)
      ? modelContradictions.map(item => {
        if (!item || typeof item !== 'object' || !('thumbnailRegion' in item)) return item;
        const { thumbnailRegion, ...legacy } = item;
        return legacy;
      })
      : modelContradictions;

    // Apply structured contradiction validation, hard conflict caps, and label consistency
    const consistencyResult = validateAndEnforceScoreConsistency({
      visualImpact: initialVisual,
      readability: initialReadability,
      curiosity: initialCuriosity,
      clarity: initialClarity,
      titleThumbnailAlignment: initialAlignment,
      structuredExtraction: parsedData.structuredExtraction,
      contradictions: legacyContradictions,
      alignmentDetails: parsedData.alignmentDetails,
      summary: parsedData.summary,
      weaknesses: parsedData.weaknesses,
      videoTitle,
      targetAudience,
      category,
    });

    const visualImpact = consistencyResult.visualImpact;
    const readability = consistencyResult.readability;
    const curiosity = consistencyResult.curiosity;
    const clarity = consistencyResult.clarity;
    const titleThumbnailAlignment = consistencyResult.titleThumbnailAlignment;
    const overallCtrScore = consistencyResult.overallScore;
    const roundedRawScore = consistencyResult.rawWeightedScore;
    const ctrGrade = consistencyResult.ctrGrade;
    const isCapped = consistencyResult.isCapped;
    const appliedCap = consistencyResult.appliedCap;
    const capReason = consistencyResult.capReason;
    const alignmentWarning = consistencyResult.alignmentWarning;

    parsedData.contradictions = consistencyResult.contradictions;
    parsedData.structuredExtraction = consistencyResult.structuredExtraction;
    parsedData.alignmentDetails = consistencyResult.alignmentDetails;
    parsedData.category = category;
    parsedData.targetAudience = targetAudience;
    if (parsedData.structuredExtraction?.categoryAdherence) {
      parsedData.categoryAdherence = parsedData.structuredExtraction.categoryAdherence;
    }
    if (parsedData.structuredExtraction?.targetAudienceFit) {
      parsedData.targetAudienceFit = parsedData.structuredExtraction.targetAudienceFit;
    }

    const legacy = legacyRevisions(parsedImage ? parsedData : {});
    // Ensure perceptionAnalysis is strictly grounded without unsupported scientific claims
    if (!parsedData.perceptionAnalysis) {
      parsedData.perceptionAnalysis = { estimatedVisualFlow: [], visualScanpath: [],
        evolutionaryTriggers: [], prioritizedDesignSuggestions: [], actionableNeuroHacks: [] };
    } else {
      const pa = parsedData.perceptionAnalysis;
      for (const [current, legacy] of [['visualAttentionHeuristicScore', 'primitiveBrainScore'],
        ['compositionClarityScore', 'perceptionManagementScore']]) {
        const value = pa[current] ?? pa[legacy];
        if (Number.isFinite(value)) pa[current] = pa[legacy] = normalizeCategoryScore(value);
        else { delete pa[current]; delete pa[legacy]; }
      }

      pa.immediateGlanceImpression = sanitizeString(
        pa.immediateGlanceImpression ?? pa.first50msGistComprehension ?? '',
        300
      );
      pa.first50msGistComprehension = pa.immediateGlanceImpression;

      if (!Array.isArray(pa.estimatedVisualFlow) || pa.estimatedVisualFlow.length === 0) {
        pa.estimatedVisualFlow = Array.isArray(pa.visualScanpath) && pa.visualScanpath.length > 0
          ? pa.visualScanpath.map((s: string) => s.replace(/\s*\(\d+[-–]\d+\s*ms\)/gi, ''))
          : [];
      }
      pa.visualScanpath = pa.estimatedVisualFlow;

      if (!Array.isArray(pa.prioritizedDesignSuggestions) || pa.prioritizedDesignSuggestions.length === 0) {
        pa.prioritizedDesignSuggestions = Array.isArray(pa.actionableNeuroHacks) && pa.actionableNeuroHacks.length > 0
          ? pa.actionableNeuroHacks
          : [];
      }
      pa.actionableNeuroHacks = pa.prioritizedDesignSuggestions;

      pa.evolutionaryTriggers ??= [];
      if (Array.isArray(pa.evolutionaryTriggers)) {
        pa.evolutionaryTriggers.forEach((trg: any) => {
          if (trg) {
            if (Number.isFinite(trg.score)) trg.score = normalizeCategoryScore(trg.score);
            else delete trg.score;
            if (!trg.psychologicalContext && trg.evolutionaryMechanism) {
              trg.psychologicalContext = trg.evolutionaryMechanism;
            } else if (!trg.evolutionaryMechanism && trg.psychologicalContext) {
              trg.evolutionaryMechanism = trg.psychologicalContext;
            }
          }
        });
      }
    }

    // Attach deterministic scores to response
    parsedData.visualImpact = visualImpact;
    parsedData.readability = readability;
    parsedData.curiosity = curiosity;
    parsedData.clarity = clarity;
    parsedData.titleThumbnailAlignment = titleThumbnailAlignment;
    parsedData.rawScore = roundedRawScore;
    parsedData.overallCtrScore = overallCtrScore;
    parsedData.overallAssessmentScore = overallCtrScore;
    parsedData.ctrGrade = ctrGrade;
    parsedData.isCapped = isCapped;
    parsedData.appliedCap = appliedCap;
    parsedData.capReason = capReason;
    parsedData.alignmentWarning = alignmentWarning;
    parsedData.scoringFormula = isCapped
      ? `Visual Impact (20%) + Readability (15%) + Curiosity (20%) + Clarity (15%) + Title Alignment (30%) = ${roundedRawScore}/100 ➔ Capped to ${overallCtrScore}/100 (${capReason || 'Conflict Cap'})`
      : 'Visual Impact (20%) + Readability (15%) + Curiosity (20%) + Clarity (15%) + Title Alignment (30%)';

    // Backwards compatibility aliases
    parsedData.visualHierarchyScore = visualImpact;
    parsedData.readabilityScore = readability;
    parsedData.emotionScore = curiosity;
    parsedData.focalPointScore = clarity;
    parsedData.titleSynergyScore = titleThumbnailAlignment;

    // Attach mismatch warning to weaknesses if genuine mismatch and not already listed
    if (!missing.has('titleThumbnailAlignment') && alignmentWarning && Array.isArray(parsedData.weaknesses)) {
      const alreadyWarned = parsedData.weaknesses.some((w: string) =>
        w.toLowerCase().includes('mismatch') ||
        w.toLowerCase().includes('alignment') ||
        w.toLowerCase().includes('disconnect') ||
        w.toLowerCase().includes('unrelated')
      );
      if (!alreadyWarned) {
        const prefix = titleThumbnailAlignment < 40 ? 'Title–Thumbnail Semantic Disconnect' : 'Title–Thumbnail Alignment Opportunity';
        parsedData.weaknesses.unshift(
          `${prefix} (${titleThumbnailAlignment}/100 alignment): ${parsedData.alignmentDetails?.alignmentExplanation || 'The thumbnail imagery does not clearly reinforce the video premise.'}`
        );
      }
    }

    const aliases: Record<string, string> = {
      visualImpact: 'visualHierarchyScore', readability: 'readabilityScore', curiosity: 'emotionScore',
      clarity: 'focalPointScore', titleThumbnailAlignment: 'titleSynergyScore',
    };
    for (const field of missing) {
      delete parsedData[field];
      delete parsedData[aliases[field]];
    }
    if (missing.has('titleThumbnailAlignment')) {
      delete parsedData.alignmentWarning;
      delete parsedData.alignmentDetails.alignmentScore;
      delete parsedData.alignmentDetails.verdict;
      delete parsedData.alignmentDetails.relationshipType;
      if (!rawAlignment) delete parsedData.alignmentDetails.alignmentExplanation;
    }
    if (missing.size) {
      for (const field of ['overallCtrScore','overallAssessmentScore','rawScore','ctrGrade',
        'scoringFormula','isCapped','appliedCap','capReason']) delete parsedData[field];
    }

    const adaptedQaFindings = getAnalyzeQaFindings({
      reviews: [...parsedData.visualAssessments, ...legacy.rows],
      hasImage: Boolean(parsedImage),
      contradictions: modelContradictions,
      structuredExtraction: parsedData.structuredExtraction,
      revisionPlan: parsedData.revisionPlan,
    });

    const qaFindings = adaptedQaFindings ?? [];
    // Bound unique boxes across both the new category output and legacy contradictions.
    const locations = new Set<string>();
    const accept = (r: {x:number;y:number;width:number;height:number}) => {
      const key = JSON.stringify([r.x,r.y,r.width,r.height]);
      if (locations.has(key)) return true;
      if (locations.size >= VISUAL_LIMITS.regions) return false;
      locations.add(key);
      return true;
    };
    for (const finding of qaFindings) {
      for (const e of finding.evidence) if (e.region && !accept(e.region)) delete e.region;
    }
    for (const review of parsedData.visualAssessments) {
      const before = review.regions.length;
      review.regions = review.regions.filter(accept);
      regionRejections.REGION_LIMIT_EXCEEDED += before - review.regions.length;
    }
    const reviews: VisualAssessment[] = parsedData.visualAssessments;
    // A supported contradiction outranks an incompatible positive alignment claim.
    if (consistencyResult.hasDirectContradiction) {
      const match = reviews.find(r => r.category === 'titleMatch');
      if (match?.status === 'evaluated' && !match.partialEvidence) {
        if (match.intent === 'strength') delete match.intent;
        match.explanation = consistencyResult.alignmentDetails.alignmentExplanation;
      }
    }
    const missingVisual = VISUAL_KEYS.filter(key => !reviews.some(r => r.category === key &&
      (r.status === 'evaluated' || r.status === 'difficult') && r.evidence && r.explanation &&
      (key === 'clutter' || key === 'emotionalImpact' ? r.score !== undefined : !missing.has(fields[key]))));
    parsedData.coverage = { core: Object.keys(inputs).length - missing.size,
      visual: VISUAL_KEYS.length - missingVisual.length, missingVisual };
    parsedData.locatedCategories = reviews.filter(r => r.regions.length).length;
    const visual = visualRows.filter((r: any) => typeof r?.action === 'string' && r.action.trim()).length;
    const proposed = visual + legacy.counts.directives + legacy.counts.tips + legacy.counts.prioritized;
    const planned = qaFindings.filter(f => f.recommendedAction).length;
    const candidates = [...reviews, ...legacy.rows].filter(r => r.action && r.evidence);
    const validatedActions = candidates.length;
    // Apply the same precedence as the finding adapter before deduplicating experiments.
    candidates.sort((a,b)=>Number(a.intent==='experiment')-Number(b.intent==='experiment') ||
      Number(b.confidence==='high')-Number(a.confidence==='high'));
    const kept: VisualAssessment[] = [];
    let duplicate = 0, conflict = 0, experiments = 0;
    for (const row of candidates) {
      const other = kept.find(r => (r.evidenceIds?.[0] ?? r.evidence) === (row.evidenceIds?.[0] ?? row.evidence) &&
        editRelation(r.action!, row.action!) !== 'compatible');
      const matches = qaFindings.some(f => f.category === row.category && f.recommendedAction === row.action &&
        f.evidence[0]?.evidenceId === row.evidenceIds?.[0]);
      if (!other && (matches || (row.intent === 'experiment' && experiments + planned < VISUAL_LIMITS.actions))) {
        kept.push(row);
        if (row.intent === 'experiment') experiments++;
      } else {
        if (other && editRelation(other.action!,row.action!) === 'duplicate') duplicate++;
        else conflict++;
        delete row.action;
        delete row.intent;
      }
    }
    parsedData.extraExperiments = legacy.rows.filter(r => r.intent === 'experiment');
    const notApplicable = reviews.filter(r => r.status === 'no_text' && r.explanation).map(r => r.category);
    const explanations = reviews.flatMap(r=>r.explanation ? [r.explanation.trim().toLowerCase()] : []);
    if (parsedData.curiosityReason) explanations.push(parsedData.curiosityReason.trim().toLowerCase());
    const repeated = explanations.length !== new Set(explanations).size;
    let inconsistentStrength = false;
    for (const review of reviews) {
      const rating = review.score ?? parsedData[fields[review.category]];
      if (review.intent === 'strength' && (rating === undefined || rating < 40 || review.status === 'difficult')) {
        delete review.intent;
        inconsistentStrength = true;
      }
    }
    parsedData.analysisCompletion = missing.size || !parsedData.curiosityReason || repeated || inconsistentStrength || adaptedQaFindings === null ||
      missingVisual.some(key => !notApplicable.includes(key)) ? 'partial' : 'complete';
    if (parsedData.analysisCompletion === 'partial') {
      delete parsedData.ctrGrade;
      delete parsedData.overallAssessmentScore;
    }
    if (staged) {
      Object.assign(parsedData, staged.critique);
      const links = resolveCritique(staged.critique, staged.raw?.sourceLinks, reviews, index.entries,
        qaFindings, consistencyResult.hasDirectContradiction,parsedData);
      if (!validateQaFindings(qaFindings)) return partial('invalid_structure');
      parsedData.reviewLinks = links.accepted;
      parsedData.extraExperiments = links.extras;
      if (links.incomplete || !validComparisons(staged.raw?.contradictions)) {
        parsedData.analysisCompletion='partial';
        parsedData.partialReason='source_gaps';
      }
      if (parsedData.analysisCompletion==='partial') {
        parsedData.partialReason ??= 'missing_assessments';
        for(const key of ['overallAssessmentScore','overallCtrScore','rawScore','ctrGrade','scoringFormula',
          'isCapped','appliedCap','capReason']) delete parsedData[key];
      }
      staged.finish(parsedData.analysisCompletion, {...links.metrics, evidenceCount:index.entries.size,
        core:parsedData.coverage.core, visual:parsedData.coverage.visual,
        acceptedRegions:reviews.reduce((n,r)=>n+r.regions.length,0),
        rejectedRegions:Object.values(regionRejections).reduce((a,b)=>a+b,0),regionRejections});
    } else if (isProtectedQaPreview()) {
      // Count only fixed decision labels. Never record the provider's prose.
      const designDecisions = {strength:0, observe:0, improve:0, experiment:0, unspecified:0, missingAction:0};
      for (const row of visualRows) {
        const intent = row?.intent;
        if (intent === 'strength' || intent === 'observe' || intent === 'improve' || intent === 'experiment') {
          designDecisions[intent]++;
          if ((intent === 'improve' || intent === 'experiment') &&
              !(typeof row.action === 'string' && row.action.trim())) designDecisions.missingAction++;
        } else designDecisions.unspecified++;
      }
      const acceptedRegions = parsedData.visualAssessments.reduce(
        (total: number, review: { regions: unknown[] }) => total + review.regions.length, 0);
      console.info(JSON.stringify({
        operation: 'analyze-thumbnail', requestId, stage: 'analysis_validated',
        completion: parsedData.analysisCompletion, notApplicable, designDecisions,
        revisionSources: { visual, ...legacy.counts }, duplicate, conflict, repeated, inconsistentStrength,
        legacyRejected: legacy.counts.tips + legacy.counts.directives + legacy.counts.prioritized - legacy.rows.length,
        locatedCategories: parsedData.locatedCategories, finalRecommendations: planned + experiments,
        visualScores: Object.fromEntries(reviews.filter(r => r.score !== undefined).map(r => [r.category, r.score])),
        scoringRules: consistencyResult.scoringRules,
        receivedRegions, categoryChecks, evidenceChecks,
        availableCoreScores: parsedData.coverage.core, availableVisualAssessments: parsedData.coverage.visual,
        missingVisual, missingCore: [...missing],
        generatedRecommendations: proposed, acceptedRecommendations: planned + experiments,
        recommendationRejections: {
          unsupportedOrIncomplete: proposed - validatedActions,
          conflictDuplicateOrLimit: Math.max(0, validatedActions - planned - experiments),
        }, visualEdits: planned, optionalExperiments: experiments,
        rejectedRecommendations: Math.max(0, proposed - planned - experiments),
        scoringRuleCount: consistencyResult.scoringRuleCount,
        assessmentCategories: parsedData.visualAssessments.map((r: { category: string }) => r.category),
        acceptedRegions, rejectedRegions: Object.values(regionRejections).reduce((sum, n) => sum + n, 0), regionRejections,
        missingScoreCount: missing.size, findingCount: qaFindings.length, qaAvailable: adaptedQaFindings !== null,
      }));
    }
    const viewerInstinct = parsedImage
      ? normalizeViewerInstinct(parsedData.viewerInstinct, parsedData.structuredExtraction, qaFindings)
      : [];

    // The checklist and optional experiments now own validated edits. Do not
    // re-expose unvalidated tips via the old details panel.
    parsedData.actionableTips = [];
    parsedData.prioritizedImprovements = [];
    parsedData.revisionPlan = normalizeRevisionPlan(parsedData.revisionPlan);

    if (videoContext) {
      parsedData.videoContext = videoContext;
    }

    return deliver({...parsedData, qaFindings, viewerInstinct,
      ...(adaptedQaFindings === null ? { qaFindingsUnavailable: true } : {})});
  } catch (error: unknown) {
    if (cancel.signal.aborted) return;
    if (staged) return partial('invalid_structure');
    if (error instanceof FallbackQuotaError) return rejectQuota(req, res, error.reservation, error.limit);
    const { errorCode } = geminiFailure(error);
    const fail = (status: number, code: string, message: string) =>
      res.status(status).json({ success: false, code, error: message });
    if (errorCode === 'GEMINI_TIMEOUT') {
      return fail(504, 'model_timeout', 'AI request timed out. Please try again.');
    }
    if (!process.env.GEMINI_API_KEY?.trim()) {
      return fail(500, 'ai_configuration', 'Server Configuration Error: AI service unavailable.');
    }
    switch (errorCode) {
      case 'GEMINI_SCHEMA_REJECTED':
      case 'GEMINI_INVALID_ARGUMENT':
      case 'GEMINI_MODEL_NOT_FOUND':
        return fail(502, 'model_request', 'AI analysis configuration is unavailable.');
      case 'GEMINI_AUTH_FAILED':
      case 'GEMINI_PERMISSION_DENIED':
        return fail(502, 'model_auth', 'AI service access is unavailable.');
      case 'GEMINI_RATE_LIMITED':
        return fail(503, 'provider_quota', 'AI service capacity reached. Please try again later.');
      case 'GEMINI_NETWORK_ERROR':
      case 'GEMINI_SERVICE_UNAVAILABLE':
        return fail(503, 'model_unavailable', 'AI service temporarily unavailable. Please try again later.');
      case 'GEMINI_TRUNCATED':
      case 'GEMINI_INCOMPLETE':
        return fail(502, 'model_incomplete', 'The AI response was incomplete. Please try again.');
      case 'GEMINI_EMPTY_RESPONSE':
        return fail(502, 'model_empty', 'AI returned no analysis. Please try again.');
      case 'GEMINI_SAFETY_BLOCKED':
        return fail(422, 'model_blocked', 'This content could not be analyzed. Try another image or title.');
    }
    console.error('Thumbnail analysis request failed.');
    return fail(500, 'analysis_failed', 'Thumbnail analysis failed. Please try again.');
  } finally {
    req.off?.('aborted',disconnect);
    res.off?.('close',disconnect);
  }
}

// ============================================================================
// HANDLER 2: /api/generate-thumbnail-concept
// ============================================================================
export async function handleGenerateThumbnailConceptRequest(req: any, res: any) {
  if (handleCors(req, res)) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  if (productionAiClosed()) return rejectDisabledProductionAi(res);

  try {
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    const authResult = await verifyAuthHeader(authHeader);
    if (authResult.error) {
      return res.status(authResult.status ?? 401).json({ success: false, code: authResult.status === 503 ? 'auth_unavailable' : 'session_expired', error: authResult.error });
    }

    const user = authResult.user;
    if (user?.conceptBeta !== true) {
      return res.status(403).json({ success: false, error: 'Thumbnail concept generation is in closed beta.' });
    }

    const endpointPath = '/api/generate-thumbnail-concept';
    const limits = TIER_LIMITS[endpointPath];

    let key: string;
    let allowedLimit: number;

    if (user && user.id) {
      key = `user:${user.id}:${endpointPath}`;
      allowedLimit = user.tier === 'pro' ? limits.pro : limits.free;
    } else {
      const clientIp = getClientIp(req);
      key = `ip:${clientIp}:${endpointPath}`;
      allowedLimit = limits.unauthenticated;
    }

    let body: any;
    try {
      body = await parseBody(req);
    } catch (error) {
      if (error instanceof RequestBodyError) {
        return res.status(error.status).json({ success: false, error: error.message });
      }
      return res.status(400).json({ success: false, error: 'Invalid JSON body in request.' });
    }

    const rawTitle = sanitizeString(body.videoTitle, 300);
    const rawTopic = sanitizeString(body.videoTopic, 2000);
    const rawContext = sanitizeString(body.videoContext, 4000);
    const rawAudience = sanitizeString(body.targetAudience, 200);
    const rawCategory = sanitizeString(body.category, 200);
    const rawEmotion = sanitizeString(body.emotionGoal, 200);
    const rawStyle = sanitizeString(body.customStyle, 300);

    if (!rawTitle || !rawTopic) {
      return res.status(400).json({ success: false, error: 'Video title and topic are required.' });
    }

    const titleCheck = sanitizeForPrompt(rawTitle);
    const topicCheck = sanitizeForPrompt(rawTopic);
    const contextCheck = sanitizeForPrompt(rawContext);
    const audienceCheck = sanitizeForPrompt(rawAudience);
    const categoryCheck = sanitizeForPrompt(rawCategory);
    const emotionCheck = sanitizeForPrompt(rawEmotion);
    const styleCheck = sanitizeForPrompt(rawStyle);

    if (
      !titleCheck.isValid ||
      !topicCheck.isValid ||
      !contextCheck.isValid ||
      !audienceCheck.isValid ||
      !categoryCheck.isValid ||
      !emotionCheck.isValid ||
      !styleCheck.isValid
    ) {
      return res.status(400).json({
        success: false,
        error: 'Invalid input detected: Disallowed instructions or keywords found in your request.',
      });
    }

    const videoTitle = titleCheck.sanitized;
    const videoTopic = topicCheck.sanitized;
    const videoContext = contextCheck.sanitized;
    const targetAudience = audienceCheck.sanitized;
    const category = categoryCheck.sanitized;
    const emotionGoal = emotionCheck.sanitized;
    const customStyle = styleCheck.sanitized;

    // Validate local configuration before consuming quota. The SDK sends nothing until generation.
    const ai = getGenAIClient();
    if (isProtectedQaPreview()) allowedLimit = QA_ATTEMPTS;
    const record = await reserveDailyQuota(key, allowedLimit);
    if (record.state !== 'reserved') return rejectQuota(req, res, record, allowedLimit);

    const systemInstruction = `You are the world's top YouTube Thumbnail Design Director, CTR expert, and AI Prompt Engineer.
Your task is to analyze the video title and topic to create a directly actionable, professional thumbnail design (AI Thumbnail Blueprint).

Rules:
- Accurately understand the video topic and viewer promise.
- Do not create deceptive clickbait; remain grounded in the true video content.
- Utilize visual psychology (Curiosity Gap, visual hierarchy, contrast, color psychology, focal point).
- Ensure the thumbnail captures attention in the first 1 second on mobile feeds.
- CRITICAL: You MUST provide all generated explanations, titles, blueprints, tutorials, and alternatives in ENGLISH.

INTELLIGENT YOUTUBE THUMBNAIL IMAGE-GENERATION PROMPT ENGINE ('imagePromptForAI' and 'blueprintDetails.aiImagePromptEnglish'):
Generate a polished, production-grade text-to-image prompt (16:9 aspect ratio) ready to paste into external AI image generators. It must NOT be a generic listing of objects with buzzwords like "8K, cinematic, masterpiece".
Follow the intelligent thumbnail reasoning pipeline:
1. Understand the video promise, central stakes, emotional tone, and curiosity source.
2. Classify content pattern (challenge, survival, tutorial, comparison, documentary, review, etc.) and tailor composition accordingly.
3. Establish ONE dominant focal point occupying 40-50% of the frame with 2 to 4 major elements total; ensure instant 1-second comprehension at mobile scale.
4. Specify explicit composition: camera angle, shot distance (medium close-up, dynamic angle; avoid distant landscapes unless essential to scale), crop, subject placement, and scale in frame.
5. Factual consistency: preserve all numbers, brands, or products from the title without inventing unverified scenes.
6. Text handling: max 1 punchy 2-4 word phrase in quotation marks, or explicitly "no text, clean visual only".
7. Avoid generic AI buzzwords ("8K", "cinematic", "masterpiece"); avoid plastic AI skin, floating particles, movie poster styling, and clutter.
8. Structure prompt in logical order: 1) Objective & connection to video, 2) Visual concept & curiosity gap, 3) Main subject & scale, 4) Expression & pose, 5) Camera framing & crop, 6) Supporting props, 7) Background & separation, 8) Lighting & contrast, 9) Mobile feed readability, 10) Text instruction, 11) Specific negative constraints, 12) --ar 16:9.`;

    let userPrompt = `Video Title: "${videoTitle.replace(/"/g, '\\"')}"`;
    if (videoContext) {
      userPrompt += `\nUser-Provided Video Context / Transcript / Key Moments: "${videoContext.replace(/"/g, '\\"')}"`;
    }
    userPrompt += `\nVideo Summary: "${videoTopic.replace(/"/g, '\\"')}"
Target Audience: "${targetAudience || 'General YouTube Audience'}"
Category: "${category || 'General'}"
Target Emotion: "${emotionGoal || 'Curiosity & Shock'}"
Custom Style Preference: "${customStyle || 'Modern, high-contrast, cinematic lighting'}"`;

    const resultText = await generateContentWithFallback(
      ai,
      {
        systemInstruction,
        contents: userPrompt,
        reserveFallback: fallbackReservation(key, allowedLimit),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            conceptTitle: { type: Type.STRING, description: 'Catchy name for this thumbnail concept' },
            conceptRationale: { type: Type.STRING, description: 'Concept rationale and hypothesized design advantages in English' },
            textHookOnThumbnail: { type: Type.STRING, description: 'Max 2-4 word punchy text overlay on image (or empty string if text-free)' },
            mainFocalSubject: { type: Type.STRING, description: 'What/who should be the center element' },
            backgroundDescription: { type: Type.STRING, description: 'Background composition, blur level, lighting' },
            colorPalette: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  hex: { type: Type.STRING },
                  role: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['hex', 'role', 'reason'],
              },
            },
            compositionSteps: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Step by step how to arrange elements in Canva/Photoshop',
            },
            recommendedFontsAndEffects: { type: Type.STRING, description: 'Font styles, drop shadows, stroke outlines recommended' },
            titleVariants: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 matching alternative YouTube titles for testing',
            },
            imagePromptForAI: {
              type: Type.STRING,
              description: 'Polished, directly usable 16:9 image-generation prompt following the intelligent thumbnail reasoning pipeline (connection to video promise, category-specific composition, single dominant focal point, mobile readability, curiosity gap, explicit text or no-text, negative constraints, and --ar 16:9). No generic buzzwords.',
            },
            blueprintDetails: {
              type: Type.OBJECT,
              description: 'Comprehensive AI Thumbnail Blueprint structure',
              properties: {
                generalConcept: { type: Type.STRING, description: '2-3 sentence concept overview and hypothesis in English' },
                mainObject: {
                  type: Type.OBJECT,
                  properties: {
                    size: { type: Type.STRING, description: 'Size' },
                    position: { type: Type.STRING, description: 'Position' },
                    pose: { type: Type.STRING, description: 'Pose' },
                    facialExpression: { type: Type.STRING, description: 'Facial expression' },
                    cameraAngle: { type: Type.STRING, description: 'Camera angle' },
                    keyFeaturesToHighlight: { type: Type.STRING, description: 'Key features to highlight' },
                  },
                  required: ['size', 'position', 'pose', 'facialExpression', 'cameraAngle', 'keyFeaturesToHighlight'],
                },
                background: {
                  type: Type.OBJECT,
                  properties: {
                    environment: { type: Type.STRING, description: 'Environment' },
                    atmosphere: { type: Type.STRING, description: 'Atmosphere' },
                    colors: { type: Type.STRING, description: 'Colors' },
                    blurLevel: { type: Type.STRING, description: 'Blur level' },
                    effects: { type: Type.STRING, description: 'Effects to apply' },
                  },
                  required: ['environment', 'atmosphere', 'colors', 'blurLevel', 'effects'],
                },
                lighting: {
                  type: Type.OBJECT,
                  properties: {
                    mainLight: { type: Type.STRING, description: 'Main light' },
                    rimLight: { type: Type.STRING, description: 'Rim light' },
                    glow: { type: Type.STRING, description: 'Glow effect' },
                    shadowAndContrast: { type: Type.STRING, description: 'Shadows & contrast' },
                  },
                  required: ['mainLight', 'rimLight', 'glow', 'shadowAndContrast'],
                },
                textOverlay: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING, description: 'Text hook (or text-free)' },
                    fontType: { type: Type.STRING, description: 'Font family' },
                    weight: { type: Type.STRING, description: 'Font weight' },
                    color: { type: Type.STRING, description: 'Font color' },
                    stroke: { type: Type.STRING, description: 'Outline / Stroke' },
                    position: { type: Type.STRING, description: 'Position' },
                    size: { type: Type.STRING, description: 'Font size' },
                  },
                  required: ['text', 'fontType', 'weight', 'color', 'stroke', 'position', 'size'],
                },
                colorPalette: {
                  type: Type.OBJECT,
                  properties: {
                    primaryColors: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Primary colors' },
                    accentColors: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Accent colors' },
                    colorsToAvoid: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Colors to avoid' },
                  },
                  required: ['primaryColors', 'accentColors', 'colorsToAvoid'],
                },
                eyeTrackingPath: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Estimated visual flow order based on composition (no exact timings)',
                },
                psychologicalPrinciples: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      principle: { type: Type.STRING, description: 'Principle name' },
                      reason: { type: Type.STRING, description: 'Explanation' },
                    },
                    required: ['principle', 'reason'],
                  },
                },
                aiImagePromptEnglish: {
                  type: Type.STRING,
                  description: 'Polished, directly usable 16:9 image-generation prompt following the intelligent thumbnail reasoning pipeline (connection to video promise, category-specific composition, single dominant focal point, mobile readability, curiosity gap, explicit text or no-text, negative constraints, and --ar 16:9). No generic buzzwords.',
                },
                whyItsStrongerPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Hypothesized advantages and tradeoffs of this concept',
                },
                expectedImpact: {
                  type: Type.OBJECT,
                  properties: {
                    ctrPotentialStars: { type: Type.NUMBER, description: 'Heuristic interest 1-5' },
                    curiosityStars: { type: Type.NUMBER, description: 'Curiosity rating 1-5' },
                    visualAttentionStars: { type: Type.NUMBER, description: 'Visual clarity 1-5' },
                    emotionalImpactStars: { type: Type.NUMBER, description: 'Emotional impact 1-5' },
                    abTestPriority: { type: Type.STRING, description: 'High / Medium / Low' },
                  },
                  required: ['ctrPotentialStars', 'curiosityStars', 'visualAttentionStars', 'emotionalImpactStars', 'abTestPriority'],
                },
              },
              required: [
                'generalConcept',
                'mainObject',
                'background',
                'lighting',
                'textOverlay',
                'colorPalette',
                'eyeTrackingPath',
                'psychologicalPrinciples',
                'aiImagePromptEnglish',
                'whyItsStrongerPoints',
                'expectedImpact',
              ],
            },
          },
          required: [
            'conceptTitle',
            'conceptRationale',
            'textHookOnThumbnail',
            'mainFocalSubject',
            'backgroundDescription',
            'colorPalette',
            'compositionSteps',
            'recommendedFontsAndEffects',
            'titleVariants',
            'imagePromptForAI',
            'blueprintDetails',
          ],
        },
      },
      'generate-thumbnail-concept'
    );

    let parsedData: any;
    try {
      if (!modelResponseFitsBudget(resultText)) throw new Error('Model response exceeded limits');
      parsedData = cleanAndParseJson(resultText);
      if (!validModelObject(parsedData) || typeof parsedData.conceptTitle !== 'string' || !parsedData.conceptTitle.trim()) throw new Error('Invalid model response');
    } catch {
      console.error('Rejected invalid model response in generate-thumbnail-concept.');
      return res.status(502).json({
        success: false,
        error: 'Bad Gateway: Received invalid response structure from AI model. Please retry.',
      });
    }

    if (parsedData.imagePromptForAI && typeof parsedData.imagePromptForAI === 'string') {
      parsedData.imagePromptForAI = sanitizeString(parsedData.imagePromptForAI, 3000);
    }
    if (parsedData.blueprintDetails?.aiImagePromptEnglish && typeof parsedData.blueprintDetails.aiImagePromptEnglish === 'string') {
      parsedData.blueprintDetails.aiImagePromptEnglish = sanitizeString(parsedData.blueprintDetails.aiImagePromptEnglish, 3000);
    }

    const remaining = Math.max(0, allowedLimit - record.count);

    return res.status(200).json({
      success: true,
      data: parsedData,
      quota: {
        remaining,
        limit: allowedLimit,
        resetAt: new Date(record.resetTime).toISOString(),
      },
    });
  } catch (error: any) {
    if (error instanceof FallbackQuotaError) return rejectQuota(req, res, error.reservation, error.limit);
    console.error('Thumbnail concept request failed.');
    let errorMessage = 'An unexpected error occurred while generating thumbnail concept. Please try again.';
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      return res.status(504).json({ success: false, error: 'AI request timed out. Please try again.' });
    }
    if (error?.message?.includes('GEMINI_API_KEY')) {
      errorMessage = 'Server Configuration Error: AI service unavailable.';
    } else if (
      error?.status === 503 ||
      error?.message?.includes('503') ||
      error?.message?.includes('high demand') ||
      error?.message?.includes('UNAVAILABLE')
    ) {
      errorMessage = 'The AI service is experiencing temporarily high traffic. Please wait a moment and try again.';
    } else if (
      error?.status === 429 ||
      error?.message?.includes('429') ||
      error?.message?.includes('RESOURCE_EXHAUSTED')
    ) {
      errorMessage = 'AI rate limit exceeded. Please wait a moment and try again.';
    }

    return res.status(500).json({
      success: false,
      error: errorMessage,
    });
  }
}
