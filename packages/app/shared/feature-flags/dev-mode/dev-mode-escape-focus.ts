export const DEV_MODE_ESCAPE_TARGET_ATTRIBUTE = "data-dev-mode-escape-target";

export const DEV_MODE_ESCAPE_TARGET_PROPS = {
  [DEV_MODE_ESCAPE_TARGET_ATTRIBUTE]: "",
} as const;

export function focusDevModeEscapeTargetAfterTransition(): void {
  queueMicrotask(() => {
    const doc = globalThis.document;
    if (doc === undefined) {
      return;
    }
    const active = doc.activeElement;
    if (active !== null && active !== doc.body && active.isConnected) {
      return;
    }
    doc
      .querySelector<HTMLElement>(`[${DEV_MODE_ESCAPE_TARGET_ATTRIBUTE}]`)
      ?.focus();
  });
}
