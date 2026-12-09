export type PostBootMaintenanceSettleHandlers = {
  onSettleActive: (generation: number) => void;
  isActive: (generation: number) => boolean;
  logError: (error: unknown) => void;
  onFinally: () => void;
};

export function attachPostBootMaintenanceSettle(
  maintenance: Promise<void>,
  generation: number,
  handlers: PostBootMaintenanceSettleHandlers
): Promise<void> {
  return maintenance
    .then(() => {
      if (handlers.isActive(generation)) {
        handlers.onSettleActive(generation);
      }
    })
    .catch((error: unknown) => {
      handlers.logError(error);
      if (handlers.isActive(generation)) {
        handlers.onSettleActive(generation);
      }
    })
    .finally(() => {
      handlers.onFinally();
    });
}

export function createMaintenanceSettleNotifier(deps: {
  claimImportComplete: boolean;
  onImportComplete?: () => void;
  onSettled: () => void;
}): () => void {
  return () => {
    if (deps.claimImportComplete) {
      deps.onImportComplete?.();
    }
    deps.onSettled();
  };
}
