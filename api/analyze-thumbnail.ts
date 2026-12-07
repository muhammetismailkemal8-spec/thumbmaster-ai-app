import type { FunctionRequest, FunctionResponse } from './_http-types.js';
import { handleAnalyzeThumbnailRequest } from './_lib.js';

/**
 * Vercel Serverless Function Handler
 * Route: POST /api/analyze-thumbnail
 */
export default async function handler(req: FunctionRequest, res: FunctionResponse) {
  return handleAnalyzeThumbnailRequest(req, res);
}
