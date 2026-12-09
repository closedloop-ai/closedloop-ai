import {
  DESKTOP_EMAIL_HINT_MAX_LENGTH,
  DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import { desktopBootstrapOrganizationRequestSchema } from "@repo/api/src/types/desktop-bootstrap";
import { z } from "zod";
import type {
  DesktopAuthState,
  DesktopBootstrapOrganizationInput,
  DesktopBootstrapOrganizationResult,
  DesktopBrowserSignInResult,
} from "../../shared/contracts.js";
import { DesktopAuthIpcChannel } from "../../shared/desktop-auth-ipc-channel.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import type { DesktopSignInConfirmation } from "../session/desktop-sign-in-confirmation.js";

export const DESKTOP_AUTH_STATE_CHANGED_CHANNEL =
  DesktopRendererEventChannel.AuthStateChanged;

export const DESKTOP_AUTH_IPC_CHANNELS = Object.values(DesktopAuthIpcChannel);

export type DesktopAuthManagerPort = {
  getState: () => DesktopAuthState;
  beginBrowserSignIn: (
    method?: DesktopSignInMethod,
    emailHint?: string,
    framing?: DesktopSignInFraming,
    confirmation?: DesktopSignInConfirmation
  ) => Promise<DesktopBrowserSignInResult>;
  cancelSignIn: () => void;
  confirmPendingSignIn: () => void;
  createBootstrapOrganization?: (
    input: DesktopBootstrapOrganizationInput
  ) => Promise<DesktopBootstrapOrganizationResult>;
  signOut: () => Promise<void>;
};

export type DesktopAuthIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  manager: DesktopAuthManagerPort;
  isSignInAllowed?: () => boolean;
  signOut?: () => Promise<void>;
  bringWindowToFront?: () => void;
};

type IpcMainLike = {
  handle: (
    channel: DesktopAuthIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

function assertTrustedSender(deps: DesktopAuthIpcDeps, event: unknown): void {
  const sender =
    event && typeof event === "object"
      ? (event as { sender?: unknown }).sender
      : undefined;
  if (!deps.isTrustedSender(sender)) {
    throw new Error("untrusted sender");
  }
}

export function registerDesktopAuthIpcHandlers(
  ipcMain: IpcMainLike,
  deps: DesktopAuthIpcDeps
): void {
  ipcMain.handle(DesktopAuthIpcChannel.GetState, (event): DesktopAuthState => {
    assertTrustedSender(deps, event);
    return deps.manager.getState();
  });

  ipcMain.handle(
    DesktopAuthIpcChannel.BeginSignIn,
    (
      event,
      method: unknown,
      emailHint: unknown,
      framing: unknown,
      options: unknown
    ): Promise<DesktopBrowserSignInResult> => {
      assertTrustedSender(deps, event);
      if (deps.isSignInAllowed?.() === false) {
        return Promise.resolve({ ok: false, reason: "cancelled" });
      }
      const parsed = desktopAuthMethodArgSchema.safeParse(method);
      const parsedHint = desktopAuthEmailHintArgSchema.safeParse(emailHint);
      const parsedFraming = desktopAuthFramingArgSchema.safeParse(framing);
      const parsedOptions = desktopSignInOptionsArgSchema.safeParse(options);
      const confirmation: DesktopSignInConfirmation | undefined =
        parsedOptions.success && parsedOptions.data?.confirmAccount
          ? { onAwaitingConfirmation: deps.bringWindowToFront }
          : undefined;
      return deps.manager
        .beginBrowserSignIn(
          parsed.success ? parsed.data : undefined,
          parsedHint.success ? parsedHint.data : undefined,
          parsedFraming.success ? parsedFraming.data : undefined,
          confirmation
        )
        .then((result) => {
          if (result.ok) {
            deps.bringWindowToFront?.();
          }
          return result;
        });
    }
  );

  ipcMain.handle(DesktopAuthIpcChannel.CancelSignIn, (event): void => {
    assertTrustedSender(deps, event);
    deps.manager.cancelSignIn();
  });

  ipcMain.handle(DesktopAuthIpcChannel.SignOut, (event): Promise<void> => {
    assertTrustedSender(deps, event);
    return deps.signOut?.() ?? deps.manager.signOut();
  });

  ipcMain.handle(DesktopAuthIpcChannel.ConfirmSignIn, (event): void => {
    assertTrustedSender(deps, event);
    deps.manager.confirmPendingSignIn();
  });

  ipcMain.handle(
    DesktopAuthIpcChannel.CreateBootstrapOrganization,
    (event, input: unknown): Promise<DesktopBootstrapOrganizationResult> => {
      assertTrustedSender(deps, event);
      const parsed = desktopBootstrapOrganizationSchema.safeParse(input);
      if (!parsed.success) {
        return Promise.resolve({ ok: false, error: "invalid_request" });
      }
      return (
        deps.manager.createBootstrapOrganization?.(parsed.data) ??
        Promise.resolve({ ok: false, error: "bootstrap_unavailable" })
      );
    }
  );
}

const desktopBootstrapOrganizationSchema =
  desktopBootstrapOrganizationRequestSchema;

const desktopAuthMethodArgSchema = z.enum(DesktopSignInMethod).optional();

const desktopAuthEmailHintArgSchema = z
  .string()
  .max(DESKTOP_EMAIL_HINT_MAX_LENGTH)
  .optional();

const desktopAuthFramingArgSchema = z.enum(DesktopSignInFraming).optional();

const desktopSignInOptionsArgSchema = z
  .object({ confirmAccount: z.boolean().optional() })
  .optional();
