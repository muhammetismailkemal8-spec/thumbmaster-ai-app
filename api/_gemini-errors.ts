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
  constructor(readonly code: 'GEMINI_EMPTY_RESPONSE' | 'GEMINI_SAFETY_BLOCKED') { super(code); }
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
