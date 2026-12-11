import { z } from "zod";

export function codexToolOutputSucceeded(output: unknown): boolean | null {
  if (typeof output !== "string") {
    return null;
  }
  const header = output.split(CODEX_EXEC_OUTPUT_BODY_MARKER, 1)[0];
  const exited = CODEX_EXEC_EXIT_CODE_RE.exec(header);
  if (exited) {
    return Number(exited[1]) === 0;
  }
  const exitCode = codexJsonExitCode(output);
  return exitCode === null ? null : exitCode === 0;
}

function codexJsonExitCode(output: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  const result = CodexJsonOutputSchema.safeParse(parsed);
  return result.success ? result.data.metadata.exit_code : null;
}

const CODEX_EXEC_OUTPUT_BODY_MARKER = "\nOutput:\n";
const CODEX_EXEC_EXIT_CODE_RE = /^Process exited with code (-?\d+)$/m;
const CodexJsonOutputSchema = z.object({
  metadata: z.object({ exit_code: z.number().int() }),
});
