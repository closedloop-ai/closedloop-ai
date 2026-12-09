import { DesktopGitHubConnectState } from "../components/branches/use-desktop-github-connect";
import type { DesktopStatusBannerTone } from "./desktop-status-banner";

export const DesktopGitHubConnectSurface = {
  List: "list",
  StalledList: "stalledList",
  Panel: "panel",
} as const;
export type DesktopGitHubConnectSurface =
  (typeof DesktopGitHubConnectSurface)[keyof typeof DesktopGitHubConnectSurface];

export type DesktopGitHubConnectMessage = {
  tone: DesktopStatusBannerTone;
  message: string;
};

const STATE_MESSAGE: Partial<Record<DesktopGitHubConnectState, string>> = {
  [DesktopGitHubConnectState.Opened]:
    "Continue in the browser to connect GitHub.",
  [DesktopGitHubConnectState.SignInRequired]:
    "GitHub sign-up was not completed.",
  [DesktopGitHubConnectState.Failed]: "GitHub connect could not be opened.",
};

const STATE_TONE: Partial<
  Record<DesktopGitHubConnectState, DesktopStatusBannerTone>
> = {
  [DesktopGitHubConnectState.Opened]: "success",
  [DesktopGitHubConnectState.SignInRequired]: "warning",
  [DesktopGitHubConnectState.Failed]: "error",
};

const CONNECTION_PENDING_CONTINUATION =
  "This page updates when the connection is available.";

const RETRY_CONTINUATION = "Try again.";

const SURFACE_CONTINUATION: Record<
  DesktopGitHubConnectSurface,
  Partial<Record<DesktopGitHubConnectState, string>>
> = {
  [DesktopGitHubConnectSurface.List]: {
    [DesktopGitHubConnectState.Opened]: CONNECTION_PENDING_CONTINUATION,
    [DesktopGitHubConnectState.Failed]: "Local data remains available.",
    [DesktopGitHubConnectState.SignInRequired]: RETRY_CONTINUATION,
  },
  [DesktopGitHubConnectSurface.StalledList]: {
    [DesktopGitHubConnectState.Opened]: CONNECTION_PENDING_CONTINUATION,
    [DesktopGitHubConnectState.Failed]: RETRY_CONTINUATION,
    [DesktopGitHubConnectState.SignInRequired]: RETRY_CONTINUATION,
  },
  [DesktopGitHubConnectSurface.Panel]: {
    [DesktopGitHubConnectState.Opened]: CONNECTION_PENDING_CONTINUATION,
    [DesktopGitHubConnectState.Failed]: RETRY_CONTINUATION,
    [DesktopGitHubConnectState.SignInRequired]: RETRY_CONTINUATION,
  },
};

export function desktopGitHubConnectMessage(
  state: DesktopGitHubConnectState,
  surface: DesktopGitHubConnectSurface
): DesktopGitHubConnectMessage | null {
  const message = STATE_MESSAGE[state];
  const tone = STATE_TONE[state];
  if (!(message && tone)) {
    return null;
  }
  const continuation = SURFACE_CONTINUATION[surface][state];
  return {
    tone,
    message: continuation ? `${message} ${continuation}` : message,
  };
}

export function desktopGitHubConnectFailureMessage(
  state: DesktopGitHubConnectState,
  surface: DesktopGitHubConnectSurface
): string | null {
  const content = desktopGitHubConnectMessage(state, surface);
  if (!content || content.tone === "success") {
    return null;
  }
  return content.message;
}
