// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  Dialog,
  DialogContent,
} from "@repo/design-system/components/ui/dialog";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  UNKNOWN_ACCOUNT,
  UNKNOWN_ANALYSIS_PROGRESS,
  UNKNOWN_GITHUB_CONNECTION,
  UNKNOWN_JOINABLE_ORGANIZATION,
  UNKNOWN_ORGANIZATION_MEMBERS,
  UNKNOWN_SESSION_DISCOVERY,
} from "../guided-onboarding-data";
import { GUIDED_ONBOARDING_PHASES } from "../guided-onboarding-phase-registry";
import type {
  GuidedOnboardingPhaseSource,
  WizardPhase,
} from "../guided-onboarding-types";

const PHASE_HEADING = {
  [OnboardingPhase.Welcome]: "Discover how you (and your team) build with AI.",
  [OnboardingPhase.SessionDiscovery]: "No sessions reported yet.",
  [OnboardingPhase.Account]:
    "Learn what's working and share what you learn with your team.",
  [OnboardingPhase.CreateOrganization]: "You're the first one here!",
  [OnboardingPhase.ChooseOrganization]: "Choose an organization",
  [OnboardingPhase.SyncPolicy]: "Choose what to sync",
  [OnboardingPhase.DownloadDesktop]: "Bring Closedloop to your desktop",
  [OnboardingPhase.InviteTeam]: "Invite people you build with",
  [OnboardingPhase.ConnectGitHub]: "Checking your GitHub connection",
} as const satisfies Record<WizardPhase, string>;

const EVERY_WIZARD_PHASE = Object.keys(PHASE_HEADING) as readonly WizardPhase[];

describe("guided onboarding phase registry", () => {
  it.each(EVERY_WIZARD_PHASE)(
    "mounts %s from its registry entry alone, with no shell dispatch",
    (phase) => {
      render(
        <Dialog open>
          <DialogContent showCloseButton={false}>
            {GUIDED_ONBOARDING_PHASES[phase].render(PHASE_SOURCE)}
          </DialogContent>
        </Dialog>
      );

      const heading = screen.getByRole("heading", {
        name: PHASE_HEADING[phase],
      });
      expect(heading).not.toBeNull();
      expect(heading).not.toHaveAttribute("tabindex");
    }
  );
});

const PHASE_SOURCE: GuidedOnboardingPhaseSource = {
  account: UNKNOWN_ACCOUNT,
  accountCreated: false,
  accountMethod: null,
  accountPendingMethod: null,
  accountSignInError: null,
  allowSkipAccount: true,
  allowStagedOrganizationLogo: false,
  analysisStarted: false,
  annotations: {},
  brand: <span>Closedloop.ai</span>,
  desktopAppDownloaded: false,
  desktopMode: true,
  discovery: UNKNOWN_SESSION_DISCOVERY,
  downloadHrefs: {
    linux: "https://downloads.test/Closedloop.AppImage",
    mac: "https://downloads.test/Closedloop-universal.dmg",
    windows: "https://downloads.test/Closedloop-Setup.exe",
  },
  githubConnectError: null,
  githubConnecting: false,
  githubConnection: UNKNOWN_GITHUB_CONNECTION,
  invitedEmails: [],
  joinableOrganization: UNKNOWN_JOINABLE_ORGANIZATION,
  members: UNKNOWN_ORGANIZATION_MEMBERS,
  onComplete: vi.fn(),
  onSyncLevelChange: vi.fn(),
  organizationChosen: false,
  organizationCreationError: null,
  organizationCreating: false,
  organizationJoinError: null,
  organizationJoining: false,
  organizationName: "",
  organizationRenameError: null,
  organizationRenaming: false,
  organizationSlug: "",
  privacyHref: "/legal/privacy",
  progress: UNKNOWN_ANALYSIS_PROGRESS,
  syncError: null,
  syncLevel: DataSyncLevel.Full,
  syncSaving: false,
  termsHref: "/legal/terms",
};
