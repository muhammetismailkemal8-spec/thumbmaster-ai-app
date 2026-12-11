import { createHmac } from 'node:crypto';

// Redis TIME defines the UTC day for every instance. The reservation and expiry
// happen in the same script, including when an existing key crosses midnight.
const RESERVE_DAILY = `
local now = tonumber(redis.call('TIME')[1])
local day = math.floor(now / 86400)
local reset = (day + 1) * 86400
local function read_count(key)
  local entry = redis.call('HMGET', key, 'day', 'count')
  if not entry[1] then return 0 end
  local stored_day, count = tonumber(entry[1]), tonumber(entry[2])
  if not stored_day or not count or count < 0 then error('Invalid quota state') end
  if stored_day ~= day then return 0 end
  return count
end
local first = ARGV[3] == 'first'
local identity = read_count(KEYS[1])
local project = read_count(KEYS[2])
if first and identity >= tonumber(ARGV[1]) then return {-1, reset} end
if project >= tonumber(ARGV[2]) then return {-2, reset} end
if first then
  identity = identity + 1
  redis.call('HSET', KEYS[1], 'day', day, 'count', identity)
  redis.call('EXPIREAT', KEYS[1], reset)
end
redis.call('HSET', KEYS[2], 'day', day, 'count', project + 1)
redis.call('EXPIREAT', KEYS[2], reset)
return {first and identity or 1, reset}
`;

export type QuotaReservation =
  | { state: 'reserved'; count: number; resetTime: number }
  | { state: 'exhausted'; resetTime: number; scope?: 'project' }
  | { state: 'unavailable'; reason: QuotaFailureReason; upstreamStatus?: 401 | 403 };

type QuotaFailureReason =
  | 'ip_unavailable'
  | 'config_missing'
  | 'config_invalid'
  | 'upstash_http_auth'
  | 'upstash_http_error'
  | 'upstash_timeout'
  | 'upstash_transport_error'
  | 'upstash_command_error'
  | 'upstash_unexpected_response';

export async function reserveUpstashQuota(identity: string, limit: number, attempt: 'first' | 'fallback' = 'first'): Promise<QuotaReservation> {
  const preview = process.env.VERCEL_ENV === 'preview';
  // Keep Preview on its own Redis resource and never mix credentials.
  const [endpoint, configuredToken] = preview
    ? [process.env.THUMBMASTER_QUOTA_REDIS_REST_URL, process.env.THUMBMASTER_QUOTA_REDIS_REST_TOKEN]
    : [process.env.UPSTASH_REDIS_KV_REST_API_URL, process.env.UPSTASH_REDIS_KV_REST_API_TOKEN];
  const budget = process.env.AI_PROJECT_DAILY_MODEL_ATTEMPTS;
  if (!budget) return { state: 'unavailable', reason: 'config_missing' };
  if (!/^[1-9]\d*$/.test(budget) || !Number.isSafeInteger(Number(budget))) {
    return { state: 'unavailable', reason: 'config_invalid' };
  }
  const salt = process.env.RATE_LIMIT_IDENTITY_SALT;
  if (!endpoint || !configuredToken || !salt) return { state: 'unavailable', reason: 'config_missing' };
  // Accept a token copied from an Authorization example without adding Bearer twice.
  const token = configuredToken.trim().replace(/^Bearer[ \t]+/i, '');
  if (Buffer.byteLength(salt) < 32 || /[\r\n]/.test(configuredToken) ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    return { state: 'unavailable', reason: 'config_invalid' };
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { state: 'unavailable', reason: 'config_invalid' };
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    return { state: 'unavailable', reason: 'config_invalid' };
  }

  const signal = AbortSignal.timeout(3500);
  try {
    const key = 'thumbmaster:{daily}:identity:' + createHmac('sha256', salt).update(identity).digest('hex');
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', RESERVE_DAILY, '2', key, 'thumbmaster:{daily}:project', String(limit), budget, attempt]),
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      return { state: 'unavailable', reason: 'upstash_http_auth', upstreamStatus: response.status };
    }
    if (!response.ok) return { state: 'unavailable', reason: 'upstash_http_error' };
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) return { state: 'unavailable', reason: 'upstash_unexpected_response' };
      throw error;
    }
    if (payload?.error) return { state: 'unavailable', reason: 'upstash_command_error' };
    const [count, reset] = Array.isArray(payload?.result) && payload.result.length === 2 ? payload.result : [];
    if (!Number.isSafeInteger(reset) || reset <= 0 || reset > 253402300799 ||
        reset % 86400 !== 0 || (count !== -2 && count !== -1 && (!Number.isSafeInteger(count) || count < 1 || count > limit))) {
      return { state: 'unavailable', reason: 'upstash_unexpected_response' };
    }
    const resetTime = reset * 1000;
    if (count === -2) return { state: 'exhausted', scope: 'project', resetTime };
    return count === -1 ? { state: 'exhausted', resetTime } : { state: 'reserved', count, resetTime };
  } catch (error) {
    return {
      state: 'unavailable',
      reason: signal.aborted || (error instanceof Error && error.name === 'TimeoutError')
        ? 'upstash_timeout'
        : 'upstash_transport_error',
    };
  }
}
