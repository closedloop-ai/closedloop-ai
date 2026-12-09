export type ParsePolicyMaintenanceRerunDeps = {
  isScheduled: () => boolean;
  currentPass: () => Promise<void> | null;
  generation: () => number;
  isClosed: () => boolean;
  rerun: () => void;
};

export function createParsePolicyMaintenanceRerun(
  deps: ParsePolicyMaintenanceRerunDeps
): () => void {
  let queued = false;
  const rerunWhenIdle = (): void => {
    if (deps.isClosed()) {
      queued = false;
      return;
    }
    const pass = deps.currentPass();
    if (pass) {
      const generation = deps.generation();
      const resume = (): void => {
        if (deps.generation() === generation) {
          rerunWhenIdle();
        } else {
          queued = false;
        }
      };
      pass.then(resume, resume);
      return;
    }
    queued = false;
    deps.rerun();
  };
  return () => {
    if (queued || !deps.isScheduled() || deps.isClosed()) {
      return;
    }
    queued = true;
    rerunWhenIdle();
  };
}
