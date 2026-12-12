import type { FunctionRequest, FunctionResponse } from './_http-types.js';
import { handleCors } from './_lib.js';

export default function handler(req: FunctionRequest, res: FunctionResponse) {
  if (handleCors(req, res)) return;
  res.status(200).json({ status: 'ok', runtime: 'vercel-serverless' });
}
