/**
 * ISS-5489 (PLN-1694 M2): the invite spotlight, mounted in the real shell.
 *
 * `should-show-invite-spotlight.test.ts` owns the decision table; this suite
 * owns what the predicate cannot see — WHERE the nudge draws (ISS-14699: an
 * inline card in the sidebar footer, never a floating pop-up over the topbar),
 * that it waits unanswered while the sidebar is off screen, that "Maybe later"
 * is written to disk and therefore survives a relaunch, that "Invite your
 * team" reaches the real dialog, and that it never stacks under the Getting
 * started card's own "Invite teammates" step.
 */

import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountStatus,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import {
  GETTING_STARTED_CARD_LABEL,
  GETTING_STARTED_STEP_CONTENT,
} from "@repo/app/onboarding/components/getting-started-card-shell";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import type { SyncConsentRecord } from "../../../../shared/sync-consent";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { resetDesktopIdentityCacheForTests } from "../../../shared-agent-sessions/use-desktop-identity";
import { inviteSpotlightDismissedStorageKey } from "../../dashboard/dashboard-storage-keys";
import { Sidebar } from "../../layout/Sidebar";
import { Topbar } from "../../layout/Topbar";
import {
  getBlockingOnboardingModalOpen,
  setBlockingOnboardingModalOpen,
} from "../blocking-onboarding-modal-store";
import {
  INVITE_SPOTLIGHT_BODY,
  INVITE_SPOTLIGHT_DISMISS_LABEL,
  INVITE_SPOTLIGHT_INVITE_LABEL,
  INVITE_SPOTLIGHT_TITLE,
  InviteSpotlightProvider,
} from "../invite-spotlight";

/**
 * The server's guided run, when a case supplies one. Unset, the real hook
 * answers, which is what every case before ISS-14699's hide rule ran against.
 * The real hook is always CALLED so hook order never depends on the case.
 */
const guidedRun = vi.hoisted(() => ({
  snapshot: undefined as GuidedOnboardingSnapshot | undefined,
}));

vi.mock(
  "@repo/app/onboarding/hooks/use-guided-onboarding",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/onboarding/hooks/use-guided-onboarding")
      >();
    return {
      ...actual,
      useGuidedOnboardingSnapshot: (
        ...args: Parameters<typeof actual.useGuidedOnboardingSnapshot>
      ) => {
        const result = actual.useGuidedOnboardingSnapshot(...args);
        return guidedRun.snapshot
          ? { ...result, data: guidedRun.snapshot, isLoading: false }
          : result;
      },
    };
  }
);

const ORG_ID = "org_acme";
const USER_ID = "user_1";
const INVITE_LABEL = "Invite your team";
const SIDEBAR_TOGGLE_LABEL = /sidebar$/i;
const POPOVER_SELECTOR = '[data-slot="popover-content"]';
const SIDEBAR_FOOTER_SELECTOR = '[data-sidebar="footer"]';
const SIDEBAR_MENU_BUTTON_SELECTOR = '[data-sidebar="menu-button"]';
const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 500;

const CONSENTED: SyncConsentRecord = {
  bound: true,
  organizationId: ORG_ID,
  tier: "metadata",
};

const UNBOUND_CONSENT: SyncConsentRecord = {
  bound: false,
  organizationId: null,
  tier: "metadata",
};

const NEXT_USER_ID = "user_2";
const NEXT_ORG_ID = "org_other";
const EMAIL_LABEL = "Email address";
const DRAFT_EMAIL = "<redacted-email>";

function emailFieldValue(scope: HTMLElement): string {
  return (
    within(scope).getByRole("textbox", {
      name: EMAIL_LABEL,
    }) as HTMLInputElement
  ).value;
}

let innerWidthDescriptor: PropertyDescriptor | undefined;

beforeAll(() => {
  innerWidthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
});

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
    writable: true,
  });
}

const bridge = {
  getDesktopAuthState: vi.fn(),
  getDesktopIdentity: vi.fn(),
  getSyncConsentRecord: vi.fn(),
  onDesktopAuthStateChanged: vi.fn(),
};

let pushAuthState: ((state: unknown) => void) | null = null;

let identityResult: () => {
  organizationName: string | null;
  userName: string | null;
  email: string | null;
} | null = () => ({
  organizationName: "Closedloop",
  userName: "Ada Lovelace",
  email: "ada@closedloop.ai",
});

function stubBridge(
  record: SyncConsentRecord = CONSENTED,
  readRecord: (() => Promise<SyncConsentRecord>) | null = null
) {
  bridge.getDesktopAuthState = vi.fn(() =>
    Promise.resolve({
      organizationId: ORG_ID,
      status: DesktopAuthStatus.Authenticated,
      userId: USER_ID,
    })
  );

  bridge.getDesktopIdentity = vi.fn(() => Promise.resolve(identityResult()));
  bridge.getSyncConsentRecord = vi.fn(
    readRecord ?? (() => Promise.resolve(record))
  );
  bridge.onDesktopAuthStateChanged = vi.fn((onChange: (s: unknown) => void) => {
    pushAuthState = onChange;
    return () => {
      pushAuthState = null;
    };
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: bridge,
    writable: true,
  });
}

beforeEach(() => {
  resetDesktopIdentityCacheForTests();
  identityResult = () => ({
    organizationName: "Closedloop",
    userName: "Ada Lovelace",
    email: "ada@closedloop.ai",
  });

  stubLocalStorage();
  setViewportWidth(DESKTOP_WIDTH);
  stubBridge();
  guidedRun.snapshot = undefined;
});

afterEach(() => {
  cleanup();

  setBlockingOnboardingModalOpen(false);
  Reflect.deleteProperty(window, "desktopApi");
  if (innerWidthDescriptor) {
    Object.defineProperty(window, "innerWidth", innerWidthDescriptor);
  }
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type ShellProps = {
  sidebarOpen?: boolean;

  enabledFlags?: readonly string[];
};

function Shell({ sidebarOpen = true, enabledFlags = [] }: ShellProps) {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  return (
    <DesktopAppCoreProvider>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        <NavigationProvider adapter={memoryNav.adapter}>
          <SidebarProvider open={sidebarOpen}>
            <InviteSpotlightProvider>
              <Sidebar activeNav={NavId.Sessions} />
              <Topbar breadcrumbs={[{ label: "Sessions" }]} />
            </InviteSpotlightProvider>
          </SidebarProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    </DesktopAppCoreProvider>
  );
}

function renderShell(props: ShellProps = {}) {
  return render(<Shell {...props} />);
}

/** The inline nudge card, by its accessible name, or null. */
function queryCard(): HTMLElement | null {
  return screen.queryByRole("region", { name: INVITE_SPOTLIGHT_TITLE });
}

/**
 * The card itself. Scoped rather than queried globally because its primary
 * action carries the SAME accessible name as the sidebar's own invite row — a
 * bare `getByRole("button", { name: "Invite your team" })` can match both.
 */
async function findCard(): Promise<HTMLElement> {
  return await screen.findByRole("region", { name: INVITE_SPOTLIGHT_TITLE });
}

function sidebarInviteItem(): HTMLElement | null {
  return (
    Array.from(
      document.querySelectorAll<HTMLElement>(SIDEBAR_MENU_BUTTON_SELECTOR)
    ).find((item) => item.textContent?.includes(INVITE_LABEL)) ?? null
  );
}

/**
 * Lets the consent, identity and auth reads settle, so an "it did not appear"
 * assertion is taken after the nudge COULD have appeared, not before.
 */
async function settleReads() {
  await waitFor(() => expect(bridge.getSyncConsentRecord).toHaveBeenCalled());
  await act(async () => {
    await Promise.resolve();
  });
}

describe("invite spotlight (ISS-5489)", () => {
  it("withholds the nudge while the guided onboarding takeover is up", async () => {
    renderShell();
    expect(await screen.findByText(INVITE_SPOTLIGHT_BODY)).toBeDefined();

    act(() => {
      setBlockingOnboardingModalOpen(true);
    });

    expect(getBlockingOnboardingModalOpen()).toBe(true);
    expect(screen.queryByText(INVITE_SPOTLIGHT_BODY)).toBeNull();
    expect(queryCard()).toBeNull();
  });

  it("releases the nudge when the takeover closes", async () => {
    renderShell();
    expect(await screen.findByText(INVITE_SPOTLIGHT_BODY)).toBeDefined();

    act(() => {
      setBlockingOnboardingModalOpen(true);
    });
    expect(screen.queryByText(INVITE_SPOTLIGHT_BODY)).toBeNull();

    act(() => {
      setBlockingOnboardingModalOpen(false);
    });

    expect(await screen.findByText(INVITE_SPOTLIGHT_BODY)).toBeDefined();
  });

  /**
   * THE HALF THAT IS NOT COSMETIC.
   *
   * While the nudge was a Radix `Popover` (until ISS-14699), any close was
   * `answer()` — the write of `inviteSpotlightDismissedStorageKey` — and the
   * wizard's focus moves auto-closed it, permanently consuming the arrival
   * nudge for that org. The card has no auto-close, but the withhold must
   * still spend nothing: the reader has not answered anything.
   */
  it("spends no dismissal when the takeover takes the nudge off screen", async () => {
    renderShell();
    expect(await screen.findByText(INVITE_SPOTLIGHT_BODY)).toBeDefined();

    act(() => {
      setBlockingOnboardingModalOpen(true);
    });

    // Nothing may be written: the reader has not answered anything.
    expect(
      localStorage.getItem(inviteSpotlightDismissedStorageKey(ORG_ID))
    ).toBeNull();

    act(() => {
      setBlockingOnboardingModalOpen(false);
    });
    expect(await screen.findByText(INVITE_SPOTLIGHT_BODY)).toBeDefined();
  });

  it("draws the nudge as an inline card in the sidebar footer, not a pop-up (ISS-14699)", async () => {
    renderShell();

    const card = await findCard();
    expect(within(card).getByText(INVITE_SPOTLIGHT_BODY)).toBeDefined();
    // In the footer's own flow, above the footer rows...
    expect(card.closest(SIDEBAR_FOOTER_SELECTOR)).not.toBeNull();
    // ...and nothing floating anywhere: no popover content to sit over the
    // breadcrumb, the time range or Filters.
    expect(document.querySelector(POPOVER_SELECTOR)).toBeNull();
    // The topbar toggle is no longer pointed at, so it carries no ring.
    expect(
      screen.getByRole("button", { name: SIDEBAR_TOGGLE_LABEL }).className
    ).not.toContain("ring-primary/50");
  });

  it("keeps both answers in the tab order", async () => {
    renderShell();
    const card = await findCard();

    for (const name of [
      INVITE_SPOTLIGHT_INVITE_LABEL,
      INVITE_SPOTLIGHT_DISMISS_LABEL,
    ]) {
      const button = within(card).getByRole("button", { name });
      expect(button.tabIndex).toBeGreaterThanOrEqual(0);
      expect(button.closest("[inert], [aria-hidden='true']")).toBeNull();
    }
  });

  /**
   * Nerys, 2026-12-02 (PR #10285 review): the Getting started card directly
   * above already offers "Invite teammates", so the invite card waits while
   * that step is showing and spends nothing doing so.
   */
  it("withholds the card while the Getting started card is on its Invite teammates step", async () => {
    guidedRun.snapshot = readyGuidedSnapshot({ teamInvited: false });
    renderShell();

    expect(
      await screen.findByRole("button", { name: INVITE_TEAMMATES_LABEL })
    ).toBeDefined();
    await settleReads();
    expect(queryCard()).toBeNull();
    expect(
      localStorage.getItem(inviteSpotlightDismissedStorageKey(ORG_ID))
    ).toBeNull();
  });

  /**
   * The release on the same fixture shape: with the invite step done the
   * Getting started card is gone and the invite card is owed again.
   */
  it("shows the card once the Getting started card's invite step is done", async () => {
    guidedRun.snapshot = readyGuidedSnapshot({
      githubConnected: false,
      teamInvited: true,
    });
    renderShell();

    // The Getting started card is still up, on a different step.
    expect(
      await screen.findByRole("region", { name: GETTING_STARTED_CARD_LABEL })
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: INVITE_TEAMMATES_LABEL })
    ).toBeNull();
    expect(await findCard()).toBeDefined();
  });

  it("is not answered by Escape: only the two buttons answer an inline card (ISS-14699)", async () => {
    renderShell();
    const card = await findCard();

    fireEvent.keyDown(
      within(card).getByRole("button", {
        name: INVITE_SPOTLIGHT_DISMISS_LABEL,
      }),
      { key: "Escape" }
    );

    expect(queryCard()).not.toBeNull();
    expect(
      localStorage.getItem(inviteSpotlightDismissedStorageKey(ORG_ID))
    ).toBeNull();
  });

  it("waits, unanswered, below 768px until the offcanvas sheet opens", async () => {
    setViewportWidth(MOBILE_WIDTH);

    renderShell();
    await settleReads();

    // The sheet is closed, so the sidebar — and the card in it — is not on
    // screen. Nothing points at the topbar instead, and nothing is spent.
    expect(sidebarInviteItem()).toBeNull();
    expect(queryCard()).toBeNull();
    expect(document.querySelector(POPOVER_SELECTOR)).toBeNull();
    expect(
      localStorage.getItem(inviteSpotlightDismissedStorageKey(ORG_ID))
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: SIDEBAR_TOGGLE_LABEL }));

    expect(await findCard()).toBeDefined();
  });

  it("waits, unanswered, while the desktop sidebar is collapsed offcanvas, and shows once it expands", async () => {
    // is translated to negative x, so a card there would still be in the tab
    // order with nobody able to see it. The collapsed state persists across
    // launches, so it is not a transient the next run clears.
    const view = renderShell({ sidebarOpen: false });
    await settleReads();

    expect(queryCard()).toBeNull();
    expect(document.querySelector(POPOVER_SELECTOR)).toBeNull();
    expect(
      localStorage.getItem(inviteSpotlightDismissedStorageKey(ORG_ID))
    ).toBeNull();

    view.rerender(<Shell sidebarOpen={true} />);

    expect(await findCard()).toBeDefined();
  });

  it("discards a draft invitation when the signed-in identity changes", async () => {
    stubBridge(UNBOUND_CONSENT);
    renderShell();
    fireEvent.click(
      within(await findCard()).getByRole("button", {
        name: INVITE_SPOTLIGHT_INVITE_LABEL,
      })
    );
    const dialog = await screen.findByRole("dialog", { name: INVITE_LABEL });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: EMAIL_LABEL }),
      {
        target: { value: DRAFT_EMAIL },
      }
    );
    expect(emailFieldValue(dialog)).toBe(DRAFT_EMAIL);

    act(() =>
      pushAuthState?.({
        organizationId: NEXT_ORG_ID,
        status: DesktopAuthStatus.Authenticated,
        userId: NEXT_USER_ID,
      })
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: INVITE_LABEL })).toBeNull()
    );

    fireEvent.click(
      within(await findCard()).getByRole("button", {
        name: INVITE_SPOTLIGHT_INVITE_LABEL,
      })
    );
    const reopened = await screen.findByRole("dialog", { name: INVITE_LABEL });
    expect(emailFieldValue(reopened)).toBe("");
  });

  it("shows the card beside the footer's own invite row when the workspace menu cannot hold the entry (ISS-11247)", async () => {
    // The footer keeps its invite row in any standing but `Ready`. The card is
    // independent of where that row lives: it draws in the footer either way,
    // and answering it leaves the row as the shell's invite affordance.
    identityResult = () => null;

    renderShell({ enabledFlags: [] });

    const card = await findCard();
    expect(sidebarInviteItem()).not.toBeNull();
    expect(card.contains(sidebarInviteItem())).toBe(false);

    fireEvent.click(
      within(card).getByRole("button", {
        name: INVITE_SPOTLIGHT_DISMISS_LABEL,
      })
    );
    expect(queryCard()).toBeNull();
    expect(sidebarInviteItem()).not.toBeNull();
  });

  it("suppresses on relaunch once the user says Maybe later", async () => {
    const first = renderShell();

    fireEvent.click(
      within(await findCard()).getByRole("button", {
        name: INVITE_SPOTLIGHT_DISMISS_LABEL,
      })
    );

    expect(screen.queryByText(INVITE_SPOTLIGHT_BODY)).toBeNull();

    expect(
      globalThis.localStorage.getItem(
        inviteSpotlightDismissedStorageKey(ORG_ID)
      )
    ).toBe("1");

    first.unmount();
    renderShell();

    await waitFor(() =>
      expect(bridge.getSyncConsentRecord).toHaveBeenCalledTimes(2)
    );
    expect(screen.queryByText(INVITE_SPOTLIGHT_BODY)).toBeNull();
  });

  it("opens the real invite dialog and answers the nudge", async () => {
    renderShell();

    fireEvent.click(
      within(await findCard()).getByRole("button", {
        name: INVITE_SPOTLIGHT_INVITE_LABEL,
      })
    );

    expect(
      await screen.findByRole("dialog", { name: INVITE_LABEL })
    ).toBeDefined();

    expect(
      globalThis.localStorage.getItem(
        inviteSpotlightDismissedStorageKey(ORG_ID)
      )
    ).toBe("1");
  });
});

const INVITE_TEAMMATES_LABEL =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.InviteTeam].label;

/** A settled (Ready) run for the signed-in org, with `context` overriding what is done. */
function readyGuidedSnapshot(
  context: Partial<GuidedOnboardingSnapshot["context"]>
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-invite-spotlight",
    context: {
      accountProvider: null,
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
    revision: 1,
    state: serializeOnboardingState({
      accountProvider: null,
      history: [OnboardingPhase.DashboardAvailable],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
}
