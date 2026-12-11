export type DbHostCloseSteps = {
  stopProfiling?: () => Promise<void>;
  closeDatabase?: () => Promise<void>;
};

export async function runDbHostCloseSequence(
  steps: DbHostCloseSteps
): Promise<void> {
  try {
    await steps.stopProfiling?.();
  } catch {}
  try {
    await steps.closeDatabase?.();
  } catch {}
}
