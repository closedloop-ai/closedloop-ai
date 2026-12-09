import { ClaudeCodeOtelEnvVar } from "../../src/server/otel/claude-code-env.js";

const CLAUDE_CODE_OTEL_ENV_KEYS: readonly string[] =
  Object.values(ClaudeCodeOtelEnvVar);

export function stripAmbientClaudeCodeOtelEnv(): () => void {
  const priorValues = new Map<string, string | undefined>();
  for (const key of CLAUDE_CODE_OTEL_ENV_KEYS) {
    priorValues.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }

  return () => {
    for (const [key, priorValue] of priorValues) {
      if (priorValue === undefined) {
        Reflect.deleteProperty(process.env, key);
        continue;
      }
      process.env[key] = priorValue;
    }
  };
}

export function omitClaudeCodeOtelEnv(
  env: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  const copy = { ...env };
  for (const key of CLAUDE_CODE_OTEL_ENV_KEYS) {
    Reflect.deleteProperty(copy, key);
  }
  return copy;
}
