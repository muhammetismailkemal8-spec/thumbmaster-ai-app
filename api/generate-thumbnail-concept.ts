import type { FunctionRequest, FunctionResponse } from './_http-types.js';
import { handleGenerateThumbnailConceptRequest } from './_lib.js';

/**
 * Vercel Serverless Function Handler
 * Route: POST /api/generate-thumbnail-concept
 */
export default async function handler(req: FunctionRequest, res: FunctionResponse) {
  return handleGenerateThumbnailConceptRequest(req, res);
}
