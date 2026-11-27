import { z } from 'zod';
import { readYamlFile } from './yaml.js';

export const configSchema = z
  .object({
    CONFIG_FILE: z.string().min(1).optional(),
    DATA_DIR: z.string().default('./data'),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    AUTH_MODE: z.enum(['disabled', 'oidc']).default('disabled'),
    PUBLIC_URL: z.string().url().default('http://localhost:3000'),
    OIDC_ISSUER_URL: z.string().url().optional(),
    OIDC_CLIENT_ID: z.string().min(1).optional(),
    OIDC_CLIENT_SECRET: z.string().min(1).optional(),
    OIDC_SCOPES: z.string().default('openid profile email'),
    OIDC_ALLOWED_SUBJECTS: z.string().optional(),
    APP_MASTER_KEY: z.string().optional(),
    METRICS_ENABLED: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .default('true')
      .transform((value) => value === true || value === 'true'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  })
  .superRefine((value, context) => {
    if (value.AUTH_MODE !== 'oidc') {
      return;
    }

    for (const key of ['OIDC_ISSUER_URL', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'] as const) {
      if (value[key]) {
        continue;
      }
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key} is required in OIDC mode`,
      });
    }
  });

import type { AppConfig } from './types.js';
export type { AppConfig } from './types.js';

export function readConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  let fileSettings: Record<string, unknown> = {};
  if (env.CONFIG_FILE) {
    const document = z
      .object({ settings: z.record(z.string(), z.unknown()).optional() })
      .parse(readYamlFile(env.CONFIG_FILE, env));
    fileSettings = document.settings ?? {};
    const keys = new Set(Object.keys(configSchema.shape).filter((key) => key !== 'CONFIG_FILE'));
    for (const key of Object.keys(fileSettings)) {
      if (!keys.has(key)) throw new Error(`Unknown YAML setting ${key}`);
    }
  }
  const settings = {
    ...fileSettings,
    ...Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)),
  };
  for (const key of ['OIDC_ISSUER_URL', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'APP_MASTER_KEY']) {
    if (settings[key] === '') delete settings[key];
  }
  return configSchema.parse(settings);
}
