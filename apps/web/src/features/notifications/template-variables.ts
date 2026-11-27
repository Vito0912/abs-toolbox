export function setContextValue(
  context: Record<string, unknown>,
  path: string,
  value: unknown,
): Record<string, unknown> {
  const [key, ...remaining] = path.split('.');
  if (!key) return context;
  if (!remaining.length) return { ...context, [key]: value };
  const current = context[key];
  const nested =
    current && typeof current === 'object' && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {};
  return { ...context, [key]: setContextValue(nested, remaining.join('.'), value) };
}

export function getContextValue(context: Record<string, unknown>, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === 'object' && key in value ? Reflect.get(value, key) : null,
      context,
    );
}
