// @google/genai ApiError.status is numeric. Its message can contain the entire
// upstream JSON body. Only return fixed codes and validated status numbers.
function invalidRequest(message: unknown) {
  const invalid = 'GEMINI_INVALID_ARGUMENT';
  const schema = 'GEMINI_SCHEMA_REJECTED';
  if (typeof message !== 'string') return invalid;
  let reason = message;
  try {
    const detail = JSON.parse(message)?.error;
    if (Array.isArray(detail?.details) && detail.details.some((entry: any) =>
      entry?.reason === 'API_KEY_INVALID' || entry?.reason === 'API_KEY_EXPIRED')) return 'GEMINI_AUTH_FAILED';
    if (Array.isArray(detail?.details) && detail.details.some((entry: any) =>
      Array.isArray(entry?.fieldViolations) && entry.fieldViolations.some((v: any) =>
        typeof v?.field === 'string' && /^(?:generation_?config\.)?response_?(?:json_?)?schema(?:\.|\[|$)/i.test(v.field)))) return schema;
    reason = typeof detail?.message === 'string' ? detail.message : '';
  } catch { /* Some SDK transports return plain text. */ }
  const field = /generation_?config\.response_?(?:json_?)?schema\b|invalid (?:value at )?['"]?response_?(?:json_?)?schema\b/i;
  const complexity = /schema (?:is too complex|has too many states|produces a constraint that has too many states|exceeds the maximum)/i;
  return field.test(reason) || complexity.test(reason) ? schema : invalid;
}

export class ResponseFailure extends Error {
  constructor(readonly code: 'GEMINI_TRUNCATED' | 'GEMINI_INCOMPLETE' | 'GEMINI_EMPTY_RESPONSE' | 'GEMINI_SAFETY_BLOCKED') { super(code); }
}

export function geminiFailure(error: unknown) {
  const e = error as { name?: string; status?: unknown; code?: unknown; message?: unknown; cause?: {code?: string} } | null;
  const value = e?.status ?? e?.code;
  const providerStatus = (typeof value === 'number' || typeof value === 'string') && /^[45]\d\d$/.test(String(value))
    ? Number(value) : undefined;
  const classify = () => {
    if (error instanceof ResponseFailure) return error.code;
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError' || providerStatus === 408 || providerStatus === 504 ||
        ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'].includes(e?.cause?.code ?? '')) return 'GEMINI_TIMEOUT';
    switch (providerStatus) {
      case 400: return invalidRequest(e?.message);
      case 401: return 'GEMINI_AUTH_FAILED';
      case 403: return 'GEMINI_PERMISSION_DENIED';
      case 404: return 'GEMINI_MODEL_NOT_FOUND';
      case 429: return 'GEMINI_RATE_LIMITED';
    }
    if (providerStatus && providerStatus >= 500) return 'GEMINI_SERVICE_UNAVAILABLE';
    if (e?.name === 'NetworkError' || (e?.name === 'TypeError' && e.message === 'fetch failed') ||
        ['ENOTFOUND','ECONNRESET','ECONNREFUSED','EAI_AGAIN','UND_ERR_SOCKET'].includes(String(e?.cause?.code ?? e?.code))) {
      return 'GEMINI_NETWORK_ERROR';
    }
    return 'GEMINI_UNKNOWN_ERROR';
  };
  return { providerStatus, errorCode: classify() };
}

export function usageSummary(response: import('@google/genai').GenerateContentResponse, model: string) {
  const usage = response.usageMetadata;
  const count = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : null;
  const input = count(usage?.promptTokenCount);
  const output = count(usage?.candidatesTokenCount);
  const thinking = count(usage?.thoughtsTokenCount);
  const details = usage?.promptTokensDetails;
  const image = Array.isArray(details) ? count(details.find(d => d?.modality === 'IMAGE')?.tokenCount) : null;
  // Public catalog estimate, USD per million tokens. Never add image tokens to prompt twice.
  const estimatedUsd = model === 'gemini-3.1-flash-lite' && input !== null && output !== null &&
    thinking !== null && !usage?.cachedContentTokenCount
    ? (input * 0.25 + (output + thinking) * 1.5) / 1e6 : null;
  const reason = response.candidates?.[0]?.finishReason;
  const modelVersion = response.modelVersion;
  return { promptVersion: 'v6',
    modelVersion: modelVersion && /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?(?:-\d{3})?$/.test(modelVersion) ? modelVersion : null,
    finishReason: reason && ['STOP','MAX_TOKENS','SAFETY','BLOCKLIST','PROHIBITED_CONTENT','SPII','IMAGE_SAFETY','OTHER'].includes(reason) ? reason : null,
    input, output, thinking, image, estimatedUsd };
}
