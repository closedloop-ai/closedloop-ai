export function resolvePositiveEnvNumber(
  envVarName: string,
  fallback: number
): number {
  const raw = process.env[envVarName];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
