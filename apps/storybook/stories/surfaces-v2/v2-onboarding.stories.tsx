import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingPhase,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { GETTING_STARTED_STEP_CONTENT } from "@repo/app/onboarding/components/getting-started-card-shell";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useEffect, useRef } from "react";
import { expect, waitFor, within } from "storybook/test";
import DashboardPage from "@/app/(authenticated)/[orgSlug]/dashboard/page";
import { WebGuidedOnboardingDialogHost } from "@/app/(authenticated)/components/guided-onboarding-dialog-host";
import { DashboardFallback } from "../../../desktop/src/renderer/components/dashboard/dashboard-fallback";
import { inviteSpotlightDismissedStorageKey } from "../../../desktop/src/renderer/components/dashboard/dashboard-storage-keys";
import { INVITE_SPOTLIGHT_TITLE } from "../../../desktop/src/renderer/components/onboarding/invite-spotlight";
import { NavId } from "../../../desktop/src/renderer/navigation/route-table";
import { dashboardApiRoutes } from "./fixtures/dashboard-fixtures";
import {
  guidedTourSnapshotFixture,
  settledOnboardingSnapshotFixture,
} from "./fixtures/live-app-fixtures";
import { LivePage } from "./live-page";
import {
  DESKTOP_STORY_ORGANIZATION_ID,
  DesktopPage,
} from "./test/desktop-page";

//

// The Desktop Invite Nudge stories are the desktop shell's arrival nudge
// (ISS-5489): once a signed-in desktop has recorded its sync choice, a "Share
// with your team" card asks it to invite the team. Since ISS-14699 that card
// sits inline at the bottom of the sidebar, never over the page, and waits
// while the sidebar is collapsed.

const meta = {
  title: "Surfaces/Onboarding",
  tags: ["stable"],
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

type GuidedContext = Partial<GuidedOnboardingSnapshot["context"]>;

function guidedOnboarding(
  phase: OnboardingPhase,
  context: GuidedContext = {},
  routes: FixtureRoute[] = []
): Story {
  const snapshot = guidedTourSnapshotFixture(phase);
  return {
    render: () => (
      <LivePage activePath="/dashboard">
        <WebGuidedOnboardingDialogHost />
        <DashboardPage />
      </LivePage>
    ),
    parameters: {
      appCore: {
        apiRoutes: [
          ...routes,
          {
            method: "GET",
            path: "/onboarding/guided/snapshot",
            respond: () => ({
              ...snapshot,
              context: { ...snapshot.context, ...context },
            }),
          },
          ...dashboardApiRoutes,
        ],
      },
    },
  };
}

export const GuidedWelcome: Story = guidedOnboarding(OnboardingPhase.Welcome);

export const GuidedConnectGitHub: Story = {
  ...guidedOnboarding(
    OnboardingPhase.ConnectGitHub,
    { githubConnected: false },
    [
      {
        method: "GET",
        path: "/integrations/github",
        respond: () => ({ connected: false }),
      },
    ]
  ),
  name: "Guided Connect GitHub",
};

export const GuidedInviteTeam: Story = guidedOnboarding(
  OnboardingPhase.InviteTeam,
  { teamInvited: false }
);

/**
 * A recorded sync choice for the story org: the last withhold the nudge has
 * (`shouldShowInviteSpotlight`), so with it answered the nudge is owed.
 */
const RECORDED_SYNC_CONSENT = {
  bound: true,
  organizationId: DESKTOP_STORY_ORGANIZATION_ID,
  tier: "metadata",
};

/**
 * Forgets this browser's "Maybe later" for the story org while the story is
 * mounted, and puts it back on unmount. The answer persists in localStorage,
 * so without this one press in the Storybook UI would hide the nudge from
 * every later visit to the story.
 */
function UnansweredInviteNudge({ children }: { children: ReactNode }) {
  const restore = useRef<(() => void) | null>(null);
  if (restore.current === null) {
    const key = inviteSpotlightDismissedStorageKey(
      DESKTOP_STORY_ORGANIZATION_ID
    );
    let previous: string | null = null;
    try {
      previous = localStorage.getItem(key);
      localStorage.removeItem(key);
    } catch {
      // Storage is best-effort here, as in the nudge itself.
    }
    restore.current = () => {
      try {
        if (previous === null) {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, previous);
        }
      } catch {
        // As above.
      }
    };
  }
  useEffect(
    () => () => {
      restore.current?.();
      restore.current = null;
    },
    []
  );
  return children;
}

function desktopInviteNudge(sidebarOpen: boolean): Story {
  return {
    render: () => (
      <UnansweredInviteNudge>
        <DesktopPage
          bridge={{
            getSyncConsentRecord: () => Promise.resolve(RECORDED_SYNC_CONSENT),
          }}
          navId={NavId.Dashboard}
          sidebarOpen={sidebarOpen}
        >
          <DashboardFallback />
        </DesktopPage>
      </UnansweredInviteNudge>
    ),
  };
}

/**
 * The desktop arrival nudge, inline at the bottom of the sidebar above the
 * footer rows. It is part of the sidebar's layout, so it covers nothing on the
 * page. Below 768px the sidebar is a sheet, and the card shows when the sheet
 * is opened.
 */
export const DesktopInviteNudge: Story = {
  ...desktopInviteNudge(true),
  name: "Desktop Invite Nudge",
  play: async ({ canvasElement }) => {
    if (window.innerWidth < 768) {
      return;
    }
    const card = await within(canvasElement).findByRole(
      "region",
      { name: INVITE_SPOTLIGHT_TITLE },
      { timeout: 5000 }
    );
    await expect(card.closest('[data-sidebar="footer"]')).not.toBeNull();
  },
};

/**
 * The same nudge with the sidebar collapsed: nothing shows and nothing is
 * answered. The card appears once the sidebar is expanded.
 */
export const DesktopInviteNudgeSidebarCollapsed: Story = {
  ...desktopInviteNudge(false),
  name: "Desktop Invite Nudge Sidebar Collapsed",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(
      () =>
        expect(
          canvas.getByRole("button", { name: "Expand sidebar" })
        ).toBeVisible(),
      { timeout: 5000 }
    );
    await expect(
      canvas.queryByRole("region", { name: INVITE_SPOTLIGHT_TITLE })
    ).toBeNull();
  },
};

/**
 * The nudge while the sidebar's Getting started card is on its own "Invite
 * teammates" step: the nudge waits, so the footer shows one invite prompt, not
 * two stacked. It shows once that step is done or the Getting started card is
 * gone.
 */
export const DesktopInviteNudgeUnderGettingStartedInvite: Story = {
  ...desktopInviteNudge(true),
  name: "Desktop Invite Nudge Under Getting Started Invite",
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: "/onboarding/guided/snapshot",
          respond: () => ({
            ...settledOnboardingSnapshotFixture,
            context: {
              ...settledOnboardingSnapshotFixture.context,
              teamInvited: false,
            },
          }),
        },
        ...dashboardApiRoutes,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    if (window.innerWidth < 768) {
      return;
    }
    const canvas = within(canvasElement);
    await canvas.findByRole(
      "button",
      {
        name: GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.InviteTeam]
          .label,
      },
      { timeout: 5000 }
    );
    await expect(
      canvas.queryByRole("region", { name: INVITE_SPOTLIGHT_TITLE })
    ).toBeNull();
  },
};
