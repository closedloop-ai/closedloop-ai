import type { ReactNode } from "react";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
} from "../../shared/contracts";
import { DesktopAuthProvider } from "../shared-agent-sessions/desktop-auth-provider";
import type { DesktopExistingUserResolution } from "../types/desktop-api";
import { DesktopSyncPrompt } from "./desktop-sync-prompt";

const meta = {
  title: "Composites v1.0/Desktop Shell/Desktop Sync Prompt",
  tags: ["deprecated"],
  component: DesktopSyncPrompt,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

const SIGN_IN_LABEL = "Sign in with GitHub";
const SIGNING_IN_COPY = "Opening your browser to sign in…";
const CONTROL_POLL_ATTEMPTS = 100;
const CONTROL_POLL_INTERVAL_MS = 10;

export const Hidden = {
  render: () =>
    renderScenario({
      caption: "Resolution is `none` - no prompt.",
      resolution: { kind: "none", dismissed: false },
    }),
};

export const SignInPrompt = {
  render: () =>
    renderScenario({
      caption:
        "Resolution is `prompt`, not dismissed - the sync offer with its Sign in and Not now controls.",
      resolution: { kind: "prompt", dismissed: false },
    }),
};

export const SigningIn = {
  render: () =>
    renderScenario({
      caption: "Mid sign-in: the browser handoff copy, controls disabled.",
      resolution: { kind: "prompt", dismissed: false },
    }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const control = await waitForControl(canvasElement, SIGN_IN_LABEL);
    control.click();
    await waitForText(canvasElement, SIGNING_IN_COPY);
  },
};

type SyncPromptScenario = {
  caption: string;
  resolution: DesktopExistingUserResolution;
};

const SIGNED_OUT: DesktopAuthState = {
  status: DesktopAuthStatus.SignedOut,
  userId: null,
  organizationId: null,
};

function installDesktopApiFixture(
  resolution: DesktopExistingUserResolution
): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      beginDesktopSignIn: () => new Promise(() => undefined),
      cancelDesktopSignIn: () => Promise.resolve(),
      dismissExistingUserPrompt: () => Promise.resolve(),
      getDesktopAuthState: () => Promise.resolve(SIGNED_OUT),
      getExistingUserResolution: () => Promise.resolve(resolution),
      onExistingUserResolutionChanged: () => () => undefined,
      signOutDesktop: () => Promise.resolve(),
    },
    writable: true,
  });
}

function renderScenario({
  caption,
  resolution,
}: SyncPromptScenario): ReactNode {
  installDesktopApiFixture(resolution);
  return (
    <DesktopAuthProvider>
      <div className="flex flex-col">
        <DesktopSyncPrompt />
        <p className="px-4 py-3 text-muted-foreground text-sm">{caption}</p>
      </div>
    </DesktopAuthProvider>
  );
}

function findControl(root: HTMLElement, label: string): HTMLElement | null {
  const buttons = root.querySelectorAll<HTMLElement>("button");
  for (const button of buttons) {
    if (button.textContent?.trim() === label) {
      return button;
    }
  }
  return null;
}

async function waitForControl(
  root: HTMLElement,
  label: string
): Promise<HTMLElement> {
  for (let attempt = 0; attempt < CONTROL_POLL_ATTEMPTS; attempt++) {
    const control = findControl(root, label);
    if (control) {
      return control;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, CONTROL_POLL_INTERVAL_MS);
    });
  }
  throw new Error(`"${label}" never appeared in the sync prompt`);
}

async function waitForText(root: HTMLElement, text: string): Promise<void> {
  for (let attempt = 0; attempt < CONTROL_POLL_ATTEMPTS; attempt++) {
    if (root.textContent?.includes(text)) {
      return;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, CONTROL_POLL_INTERVAL_MS);
    });
  }
  throw new Error(`"${text}" never appeared in the sync prompt`);
}
