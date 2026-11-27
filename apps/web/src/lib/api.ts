import { initClient } from '@ts-rest/core';
import { apiContract } from '@abs-toolbox/contracts/api';
import { z } from 'zod';

export const api = initClient(apiContract, { baseUrl: '', baseHeaders: {} });

export function responseError(body: unknown): string {
  const parsed = z.object({ error: z.string() }).safeParse(body);
  return parsed.success ? parsed.data.error : 'The request failed';
}

export class AuthenticationRequiredError extends Error {}
