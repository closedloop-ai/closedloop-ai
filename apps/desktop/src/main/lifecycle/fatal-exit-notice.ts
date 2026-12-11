const fatalExitHooks = new Set<() => void>();

export function onFatalExit(hook: () => void): () => void {
  fatalExitHooks.add(hook);
  return () => {
    fatalExitHooks.delete(hook);
  };
}

export function notifyFatalExit(): void {
  for (const hook of [...fatalExitHooks]) {
    try {
      hook();
    } catch {}
  }
}
