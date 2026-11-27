export function normalizeListeningDays(days: Record<string, number>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, seconds] of Object.entries(days)) {
    const matched =
      /^(\d{4}-\d{2}-\d{2})(?:$|T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$)/.exec(key);
    const day = matched?.[1] ?? key;
    result[day] = (result[day] ?? 0) + seconds;
  }
  return result;
}

export function normalizeListeningWeekdays(days: Record<string, number>): Record<string, number> {
  const names: Record<string, string> = {
    '0': 'Sunday',
    '1': 'Monday',
    '2': 'Tuesday',
    '3': 'Wednesday',
    '4': 'Thursday',
    '5': 'Friday',
    '6': 'Saturday',
    '7': 'Sunday',
  };
  const result: Record<string, number> = {};
  for (const [key, seconds] of Object.entries(days)) {
    const day = names[key] ?? key;
    result[day] = (result[day] ?? 0) + seconds;
  }
  return result;
}
