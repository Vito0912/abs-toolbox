import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export function resolveEnvironment(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (Array.isArray(value)) return value.map((item) => resolveEnvironment(item, env));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 1 && entries[0]?.[0] === 'env') {
      const name: unknown = entries[0][1];
      if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
        throw new Error('Invalid environment variable reference in YAML configuration');
      const resolved = env[name];
      if (!resolved) throw new Error(`Configuration requires environment variable ${name}`);
      return resolved;
    }
    return Object.fromEntries(entries.map(([key, item]) => [key, resolveEnvironment(item, env)]));
  }
  return value;
}

export function readYamlFile(filename: string, env: NodeJS.ProcessEnv = process.env): unknown {
  const source = readFileSync(filename, 'utf8');
  if (Buffer.byteLength(source) > 1_048_576) throw new Error('Configuration exceeds 1 MiB');
  let document: unknown;
  try {
    document = parse(source, { maxAliasCount: 0, uniqueKeys: true });
  } catch {
    throw new Error('Invalid YAML configuration (duplicate keys and aliases are not allowed)');
  }
  return resolveEnvironment(document, env);
}
