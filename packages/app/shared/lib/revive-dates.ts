export function reviveDates<T extends Record<string, unknown>>(
  data: T,
  dateFields: (keyof T)[]
): T {
  const result = { ...data };
  for (const field of dateFields) {
    const value = result[field];
    if (typeof value === "string") {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) {
        (result as Record<string, unknown>)[field as string] = parsed;
      }
    }
  }
  return result;
}
