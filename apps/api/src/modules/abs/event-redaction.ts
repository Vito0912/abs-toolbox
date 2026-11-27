const sensitiveNames = new Set([
  'apikey',
  'accesstoken',
  'refreshtoken',
  'token',
  'password',
  'secret',
  'clientsecret',
  'privatekey',
  'authorization',
  'cookie',
  'setcookie',
  'webhookurl',
]);

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();

  return (
    sensitiveNames.has(normalized) ||
    normalized.includes('password') ||
    normalized.includes('credential') ||
    normalized.endsWith('apikey') ||
    normalized.endsWith('token') ||
    normalized.endsWith('secret') ||
    normalized.includes('webhook')
  );
}

export function redactAbsEventPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactAbsEventPayload);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      isSensitiveKey(key) ? '[REDACTED]' : redactAbsEventPayload(entry),
    ]),
  );
}
