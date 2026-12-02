import type { IncomingMessage, ServerResponse } from 'node:http';

export interface FunctionRequest extends IncomingMessage {
  body?: unknown;
}

export interface FunctionResponse extends ServerResponse {
  status(code: number): FunctionResponse;
  json(value: unknown): void;
}
