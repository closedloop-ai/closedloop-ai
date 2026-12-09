import {
  RENDERER_WINDOW_GONE_MESSAGE,
  UNTRUSTED_IPC_SENDER_MESSAGE,
} from "../../shared/ipc-refusal-messages.js";

export function isTrustedIpcSender(
  isTrustedSender: (sender: unknown) => boolean,
  event: unknown
): boolean {
  const sender =
    event && typeof event === "object"
      ? (event as { sender?: unknown }).sender
      : undefined;
  return isTrustedSender(sender);
}

export function assertTrustedIpcSender(
  isTrustedSender: (sender: unknown) => boolean,
  event: unknown,
  isRendererWindowGone?: () => boolean
): void {
  if (isTrustedIpcSender(isTrustedSender, event)) {
    return;
  }
  throw new Error(
    isRendererWindowGone?.() === true
      ? RENDERER_WINDOW_GONE_MESSAGE
      : UNTRUSTED_IPC_SENDER_MESSAGE
  );
}
