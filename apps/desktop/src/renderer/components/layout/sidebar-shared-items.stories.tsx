import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@closedloop-ai/design-system/components/ui/sidebar";
import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { GETTING_STARTED_STEP_CONTENT } from "@repo/app/onboarding/components/getting-started-card-shell";
import { guidedOnboardingKeys } from "@repo/app/onboarding/hooks/use-guided-onboarding";
import type { GuidedOnboardingRun } from "@repo/app/onboarding/lib/guided-onboarding-run";
import type { SessionLimits } from "@repo/app/session-limits/types";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { LayoutDashboardIcon, ListIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY } from "../../../shared/feature-flags-labs-detail";
import { DesktopFeatureFlagProvider } from "../../feature-flags/desktop-feature-flag-provider";
import { DesktopAuthProvider } from "../../shared-agent-sessions/desktop-auth-provider";
import {
  clearGuidedOnboardingRunOverride,
  setGuidedOnboardingRunOverride,
} from "../onboarding/guided-onboarding-run-override-store";
import { assertTextAbsent, waitForText } from "../story-text-assertions";
import {
  DesktopSidebarFooterItems,
  SidebarMacDragStrip,
  useDesktopSidebarSearch,
} from "./sidebar-shared-items";

const meta = {
  title: "Composites v1.0/Desktop Shell/Sidebar Shared Items",
  tags: ["deprecated"],
  component: DesktopSidebarFooterItems,
  parameters: { layout: "centered" },
  // No controls: the footer takes no props; each scenario is a named story.
};

export default meta;

/**
 * No controls: `SidebarMacDragStrip` takes no props and `useDesktopSidebarSearch`
 * takes no arguments. Their scenario (the bridge platform, the seeded URL) is a
 * named story each, and the panel is off so no footer control implies otherwise.
 */
const NO_CONTROLS = { controls: { disable: true } };

const INVITE_LABEL = "Invite your team";
const INVITE_DIALOG_BODY = "Invite teammates by email";
const GUEST_ACCOUNT_STEP =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.CreateAccount].label;
const SESSION_LABEL = "Current session";
const WEEK_LABEL = "Current week";
const INVITE_TEAMMATES_STEP = "Invite teammates";

const STORY_ORG_ID = "org_test";
const STORY_USER_ID = "user_test";

export const SignedIn = {
  parameters: { appCore: { queryData: onboardingCache() } },
  render: () => footerStage({ fixture: { signedIn: true } }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, INVITE_LABEL);
    assertTextAbsent(canvasElement, SESSION_LABEL);
    assertTextAbsent(canvasElement, INVITE_TEAMMATES_STEP);
    pressButton(canvasElement, INVITE_LABEL);
    await waitForDocumentText(INVITE_DIALOG_BODY);
    await dismissDialog();
  },
};

export const Guest = {
  parameters: { appCore: { queryData: onboardingCache() } },
  render: () => (
    <PublishedGuestRun>
      {footerStage({ fixture: { signedIn: false } })}
    </PublishedGuestRun>
  ),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    postedGuestEvents = [];
    await waitForText(canvasElement, GUEST_ACCOUNT_STEP);
    assertTextAbsent(canvasElement, INVITE_LABEL);
    pressButton(canvasElement, GUEST_ACCOUNT_STEP);
    const posted = postedGuestEvents.at(-1);
    if (
      posted?.type !== OnboardingEvent.ResumePendingStep ||
      posted.step !== PendingOnboardingStep.CreateAccount
    ) {
      throw new Error("the press did not resume the guest run's Account step");
    }
    assertDocumentTextAbsent(INVITE_DIALOG_BODY);
  },
};

export const SessionLimitsOn = {
  parameters: { appCore: { queryData: onboardingCache() } },
  render: () =>
    footerStage({
      fixture: {
        openFlags: [DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY],
        sessionLimits: usageSnapshot(),
        signedIn: true,
      },
    }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, SESSION_LABEL);
    await waitForText(canvasElement, WEEK_LABEL);
    await waitForText(canvasElement, INVITE_LABEL);
  },
};

export const SessionLimitsOnWithoutSnapshot = {
  parameters: { appCore: { queryData: onboardingCache() } },
  render: () =>
    footerStage({
      fixture: {
        deferSessionLimits: true,
        openFlags: [DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY],
        signedIn: true,
      },
    }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, INVITE_LABEL);
    await waitForSnapshotPending(canvasElement);
    await deliverSessionLimits(null);
    await waitForSnapshotSettled(canvasElement);
    assertTextAbsent(canvasElement, SESSION_LABEL);
    assertTextAbsent(canvasElement, WEEK_LABEL);
  },
};

export const GuidedCardPending = {
  parameters: {
    appCore: { queryData: onboardingCache({ teamInvited: false }) },
  },
  render: () => footerStage({ fixture: { signedIn: true } }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, INVITE_TEAMMATES_STEP);
    await waitForText(canvasElement, INVITE_LABEL);
  },
};

export const InSidebarColumn = {
  parameters: {
    appCore: { queryData: onboardingCache({ teamInvited: false }) },
  },
  render: () => (
    <Stage
      fixture={{
        openFlags: [DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY],
        sessionLimits: usageSnapshot(),
        signedIn: true,
      }}
    >
      <div className="flex h-[40rem] w-64 flex-col justify-between rounded-md bg-sidebar p-2 text-sidebar-foreground">
        <SidebarMenu className="gap-0">
          <NeighborRow icon={<LayoutDashboardIcon />} label="Dashboard" />
          <NeighborRow icon={<ListIcon />} label="Sessions" />
        </SidebarMenu>
        <div className="flex flex-col gap-2">
          <DesktopSidebarFooterItems />
        </div>
      </div>
    </Stage>
  ),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, SESSION_LABEL);
    await waitForText(canvasElement, INVITE_TEAMMATES_STEP);
    await waitForText(canvasElement, INVITE_LABEL);
  },
};

export const MacDragStrip = {
  parameters: NO_CONTROLS,
  render: () => windowChromeStage({ platform: "darwin" }),
  play: ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const strip = canvasElement.querySelector(DRAG_STRIP_SELECTOR);
    if (!strip) {
      throw new Error("the mac drag strip did not render");
    }
    if (strip.getAttribute("aria-hidden") !== "true") {
      throw new Error("the drag strip must be hidden from assistive tech");
    }
  },
};

export const NonMacNoDragStrip = {
  parameters: NO_CONTROLS,
  render: () => windowChromeStage({ platform: "linux" }),
  play: ({ canvasElement }: { canvasElement: HTMLElement }) => {
    if (canvasElement.querySelector(DRAG_STRIP_SELECTOR)) {
      throw new Error("a non-mac platform must not render the drag strip");
    }
  },
};

export const SearchEmpty = {
  parameters: NO_CONTROLS,
  render: () => searchStage("/sessions"),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForInput(canvasElement);
    if (searchInput(canvasElement)?.value !== "") {
      throw new Error("the search field should start empty");
    }
    assertNoClearButton(canvasElement);
  },
};

export const SearchWithQuery = {
  parameters: NO_CONTROLS,
  render: () => searchStage(`/sessions?search=${SEARCH_QUERY_PARAM}`),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForInput(canvasElement);
    if (searchInput(canvasElement)?.value !== SEARCH_QUERY) {
      throw new Error(`the search field should read "${SEARCH_QUERY}"`);
    }
    if (!findButtonByLabel(canvasElement, CLEAR_SEARCH_LABEL)) {
      throw new Error("a seeded query must show the clear affordance");
    }
  },
};

const DRAG_STRIP_SELECTOR = ".app-region-drag";
const CLEAR_SEARCH_LABEL = "Clear search";
const SEARCH_QUERY = "refactor auth middleware";
const SEARCH_QUERY_PARAM = "refactor%20auth%20middleware";
const POLL_ATTEMPTS = 120;
const POLL_INTERVAL_MS = 25;
const SNAPSHOT_SKELETON = '[data-testid="session-limits-loading"]';

type Fixture = {
  deferSessionLimits?: boolean;
  openFlags?: readonly string[];
  platform?: "darwin" | "linux";
  sessionLimits?: SessionLimits | null;
  signedIn: boolean;
};

function usageSnapshot(): SessionLimits {
  const now = Date.now();
  const hoursFromNow = (hours: number) =>
    new Date(now + hours * 3_600_000).toISOString();
  return {
    extraUsage: {
      isEnabled: true,
      monthlyLimitUsd: 50,
      usedCreditsUsd: 8.25,
      utilization: 16.5,
    },
    fetchedAt: new Date(now - 60_000).toISOString(),
    fiveHour: { resetsAt: hoursFromNow(3), utilization: 42 },
    sevenDay: { resetsAt: hoursFromNow(72), utilization: 68 },
    sevenDayOpus: { resetsAt: hoursFromNow(72), utilization: 21 },
    sevenDaySonnet: { resetsAt: hoursFromNow(72), utilization: 55 },
    source: "usage_api",
  };
}

function onboardingCache(
  context: Partial<GuidedOnboardingSnapshot["context"]> = {}
) {
  return [
    [
      guidedOnboardingKeys.snapshot(
        OnboardingHost.Desktop,
        STORY_ORG_ID,
        STORY_USER_ID
      ),
      storyOnboardingSnapshot(context),
    ],
  ] as const;
}

function storyOnboardingSnapshot(
  context: Partial<GuidedOnboardingSnapshot["context"]> = {}
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-story",
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: true,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: true,
      ...context,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 3,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.GitHub,
      history: [
        OnboardingPhase.DashboardAvailable,
        OnboardingPhase.DashboardTour,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
}

let postedGuestEvents: OnboardingEventInput[] = [];

function PublishedGuestRun({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const run: GuidedOnboardingRun = {
      isLoading: false,
      postTransition: (_snapshot, event) => {
        postedGuestEvents.push(event);
      },
      snapshot: storyOnboardingSnapshot(),
    };
    setGuidedOnboardingRunOverride(run);
    return () => clearGuidedOnboardingRunOverride(run);
  }, []);
  return children;
}

function installBridge({
  deferSessionLimits = false,
  openFlags = [],
  platform = "darwin",
  sessionLimits,
  signedIn,
}: Fixture): () => void {
  const original = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      platform,
      getRuntimeStatus: () => Promise.resolve({ isPackaged: false }),
      getDesktopAuthState: () =>
        Promise.resolve(
          signedIn
            ? {
                status: DesktopAuthStatus.Authenticated,
                userId: STORY_USER_ID,
                organizationId: STORY_ORG_ID,
              }
            : {
                status: DesktopAuthStatus.SignedOut,
                userId: null,
                organizationId: null,
              }
        ),
      getDesktopFeatureFlags: () =>
        Promise.resolve({
          flags: Object.fromEntries(openFlags.map((key) => [key, true])),
          resolved: true,
          userId: STORY_USER_ID,
        }),
      ...sessionLimitsMember({ deferSessionLimits, sessionLimits }),
    },
    writable: true,
  });
  return () => {
    if (original) {
      Object.defineProperty(window, "desktopApi", original);
      return;
    }
    Reflect.deleteProperty(window, "desktopApi");
  };
}

function Stage({
  children,
  fixture,
}: {
  children: ReactNode;
  fixture: Fixture;
}) {
  const restore = useRef<(() => void) | null>(null);
  if (restore.current === null) {
    restore.current = installBridge(fixture);
  }
  useEffect(
    () => () => {
      restore.current?.();
      restore.current = null;
    },
    []
  );

  return (
    <DesktopAuthProvider>
      <DesktopFeatureFlagProvider>
        <SidebarProvider className="min-h-0 w-auto">{children}</SidebarProvider>
      </DesktopFeatureFlagProvider>
    </DesktopAuthProvider>
  );
}

function footerStage({ fixture }: { fixture: Fixture }): ReactNode {
  return (
    <Stage fixture={fixture}>
      <div className="flex w-64 flex-col gap-2 rounded-md bg-sidebar p-2 text-sidebar-foreground">
        <DesktopSidebarFooterItems />
      </div>
    </Stage>
  );
}

function NeighborRow({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton className="text-sm">
        {icon}
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function windowChromeStage({
  platform,
}: {
  platform: "darwin" | "linux";
}): ReactNode {
  return (
    <Stage fixture={{ platform, signedIn: true }}>
      <div className="relative w-64 rounded-md border border-dashed bg-sidebar p-2 text-sidebar-foreground">
        {platform === "darwin" ? (
          <div
            aria-hidden="true"
            className="absolute top-2.5 left-3 flex gap-2"
          >
            <span className="size-3 rounded-full bg-red-500" />
            <span className="size-3 rounded-full bg-yellow-500" />
            <span className="size-3 rounded-full bg-green-500" />
          </div>
        ) : null}
        <SidebarMacDragStrip />
        <SidebarMenu className="gap-0">
          <NeighborRow icon={<LayoutDashboardIcon />} label="Dashboard" />
          <NeighborRow icon={<ListIcon />} label="Sessions" />
        </SidebarMenu>
      </div>
    </Stage>
  );
}

function SidebarSearchControl() {
  return <>{useDesktopSidebarSearch()}</>;
}

function searchStage(initialPath: string): ReactNode {
  return <SearchStage initialPath={initialPath} />;
}

function SearchStage({ initialPath }: { initialPath: string }) {
  const [navigation] = useState(() => createMemoryNavigation({ initialPath }));
  return (
    <Stage fixture={{ signedIn: true }}>
      <NavigationProvider adapter={navigation.adapter}>
        <div className="w-64 rounded-md bg-sidebar p-2 text-sidebar-foreground">
          <SidebarSearchControl />
        </div>
      </NavigationProvider>
    </Stage>
  );
}

function searchInput(root: HTMLElement): HTMLInputElement | null {
  return root.querySelector<HTMLInputElement>('input[aria-label="Search"]');
}

function findButton(root: ParentNode, name: string): HTMLElement | null {
  return (
    Array.from(root.querySelectorAll<HTMLElement>("button")).find(
      (element) => element.textContent?.trim() === name
    ) ?? null
  );
}

function findButtonByLabel(
  root: ParentNode,
  label: string
): HTMLElement | null {
  return root.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
}

function assertNoClearButton(root: HTMLElement): void {
  if (findButtonByLabel(root, CLEAR_SEARCH_LABEL)) {
    throw new Error("an empty search must not offer a clear affordance");
  }
}

function pressButton(root: ParentNode, name: string): void {
  const button = findButton(root, name);
  if (!button) {
    throw new Error(`No button labelled "${name}" in this story canvas`);
  }
  button.click();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForInput(root: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    if (searchInput(root)) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error("the search field never rendered");
}

async function waitForDocumentText(text: string): Promise<void> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    if (document.body.textContent?.includes(text)) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`"${text}" never appeared in the document`);
}

function assertDocumentTextAbsent(text: string): void {
  if (document.body.textContent?.includes(text)) {
    throw new Error(`"${text}" must not appear in the document`);
  }
}

async function dismissDialog(): Promise<void> {
  const dialog = document.querySelector('[role="dialog"]');
  const close = dialog
    ? Array.from(dialog.querySelectorAll<HTMLElement>("button")).find(
        (element) => DISMISS_LABELS.includes(element.textContent?.trim() ?? "")
      )
    : null;
  if (!close) {
    throw new Error("the open dialog has no Close control");
  }
  close.click();
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    if (!document.querySelector('[role="dialog"]')) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error("the dialog did not close");
}

const DISMISS_LABELS = ["Close"];

function sessionLimitsMember({
  deferSessionLimits,
  sessionLimits,
}: Pick<Fixture, "deferSessionLimits" | "sessionLimits">): {
  getSessionLimits?: () => Promise<SessionLimits | null>;
} {
  if (deferSessionLimits) {
    return { getSessionLimits: openSnapshotRead() };
  }
  if (sessionLimits === undefined) {
    return {};
  }
  return { getSessionLimits: () => Promise.resolve(sessionLimits) };
}

let answerSnapshotRead: ((snapshot: SessionLimits | null) => void) | null =
  null;
let snapshotRead: Promise<SessionLimits | null> | null = null;

function openSnapshotRead(): () => Promise<SessionLimits | null> {
  const pending = new Promise<SessionLimits | null>((resolve) => {
    answerSnapshotRead = resolve;
  });
  snapshotRead = pending;
  return () => pending;
}

async function deliverSessionLimits(
  snapshot: SessionLimits | null
): Promise<void> {
  if (!(answerSnapshotRead && snapshotRead)) {
    throw new Error("no deferred session-limits read is open");
  }
  answerSnapshotRead(snapshot);
  await snapshotRead;
}

async function waitForSnapshotPending(root: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    if (root.querySelector(SNAPSHOT_SKELETON)) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error("the session-limits skeleton never rendered");
}

async function waitForSnapshotSettled(root: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    if (!root.querySelector(SNAPSHOT_SKELETON)) {
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error("the session-limits skeleton never cleared");
}
