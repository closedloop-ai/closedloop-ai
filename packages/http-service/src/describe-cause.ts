export function describeCause(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error;
  }
  const code: unknown = Reflect.get(error, "code");
  return typeof code === "string" && code.length > 0 ? code : error.name;
}
