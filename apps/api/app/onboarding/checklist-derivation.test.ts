import { ChecklistItemId } from "@repo/api/src/types/onboarding";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: vi.fn(),
}));

const { withDb } = await import("@repo/database");
const { onboardingService } = await import("./service");

const EXPECTED_DESKTOP_HREF =
  "https://github.com/closedloop-ai/closedloop-ai/releases/tag/desktop-latest";

const MACOS_INSTALLER_SUFFIX = /\.dmg$/;
const OTHER_PLATFORM_INSTALLER_SUFFIX = /\.(exe|msi|deb|rpm|AppImage)$/;

const DESKTOP_ROW_KEYS = [
  "completed",
  "description",
  "external",
  "href",
  "id",
  "label",
];

const ORG_ID = "org-1";
const USER_ID = "user-1";

type DbOverrides = {
  teamCount?: number;
  projectCount?: number;
  computeTarget?: { id: string } | null;
  githubInstallation?: { id: string } | null;
  googleIntegration?: { id: string } | null;
  userCount?: number;
  callerDismissedAt?: Date | null;
  invitesSentAt?: string | null;
  githubUserConnection?: { revokedAt: Date | null; scopes: string[] } | null;
};

const computeTargetFindFirst = vi.fn();

function stubDb(overrides: DbOverrides = {}) {
  computeTargetFindFirst.mockResolvedValue(overrides.computeTarget ?? null);

  const db = {
    organization: {
      findUnique: vi.fn().mockResolvedValue({
        settings: {
          onboarding: {
            wizardCompletedAt: "2026-08-01T00:00:00Z",
            invitesSentAt: overrides.invitesSentAt ?? null,
          },
        },
      }),
    },
    team: { count: vi.fn().mockResolvedValue(overrides.teamCount ?? 1) },
    project: { count: vi.fn().mockResolvedValue(overrides.projectCount ?? 1) },
    computeTarget: { findFirst: computeTargetFindFirst },
    gitHubInstallation: {
      findFirst: vi
        .fn()
        .mockResolvedValue(overrides.githubInstallation ?? null),
    },
    gitHubUserConnection: {
      findUnique: vi
        .fn()
        .mockResolvedValue(overrides.githubUserConnection ?? null),
    },
    googleIntegration: {
      findUnique: vi
        .fn()
        .mockResolvedValue(overrides.googleIntegration ?? null),
    },
    user: {
      count: vi.fn().mockResolvedValue(overrides.userCount ?? 1),
      findFirst: vi.fn().mockResolvedValue({
        onboardingChecklistDismissedAt: overrides.callerDismissedAt ?? null,
      }),
    },
    onboardingAttempt: { findFirst: vi.fn().mockResolvedValue(null) },
  };

  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );
}

async function getDesktopItem() {
  const status = await onboardingService.getStatus(ORG_ID, USER_ID);
  return status.checklist.find(
    (item) => item.id === ChecklistItemId.DownloadDesktop
  );
}

async function getInviteItem() {
  const status = await onboardingService.getStatus(ORG_ID, USER_ID);
  return status.checklist.find(
    (item) => item.id === ChecklistItemId.InviteMembers
  );
}

describe("onboarding checklist — invite row", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stays incomplete for a lone member who has invited nobody", async () => {
    stubDb({ userCount: 1, invitesSentAt: null });

    expect((await getInviteItem())?.completed).toBe(false);
  });

  it("completes on a recorded send, before the invitee accepts", async () => {
    stubDb({ userCount: 1, invitesSentAt: "2026-08-19T00:00:00Z" });

    expect((await getInviteItem())?.completed).toBe(true);
  });

  it("completes on a second member for an org that never recorded a send", async () => {
    stubDb({ userCount: 2, invitesSentAt: null });

    expect((await getInviteItem())?.completed).toBe(true);
  });

  it("points at the members deep link inside the organization tab", async () => {
    stubDb({ userCount: 1 });

    expect((await getInviteItem())?.href).toBe(
      "/settings?tab=organization#/organization-members"
    );
  });
});

describe("onboarding checklist — desktop download row", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("points a brand-new user at the public mirror, not the private repo", async () => {
    stubDb();

    const item = await getDesktopItem();

    expect(item?.href).toBe(EXPECTED_DESKTOP_HREF);
    expect(item?.external).toBe(true);
  });

  it("names no platform in the download target, so no reader is misrouted", async () => {
    stubDb();

    const href = (await getDesktopItem())?.href ?? "";

    expect(href).not.toMatch(MACOS_INSTALLER_SUFFIX);
    expect(href).not.toMatch(OTHER_PLATFORM_INSTALLER_SUFFIX);
    expect(href).not.toContain("/releases/download/");
  });

  it("keeps the row shape an older client already understands", async () => {
    stubDb();

    const item = await getDesktopItem();

    expect(Object.keys(item ?? {}).sort()).toEqual(DESKTOP_ROW_KEYS);
    expect(Object.values(item ?? {}).some((value) => value === null)).toBe(
      false
    );
  });

  it("stays incomplete until a real desktop registers", async () => {
    stubDb({ computeTarget: null });

    expect((await getDesktopItem())?.completed).toBe(false);
  });

  it("completes once a compute target exists", async () => {
    stubDb({ computeTarget: { id: "ct-1" } });

    expect((await getDesktopItem())?.completed).toBe(true);
  });

  it("asks whether THIS user installed, not whether anyone in the org did", async () => {
    stubDb();

    await getDesktopItem();

    expect(computeTargetFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: ORG_ID,
          userId: USER_ID,
          isCloudSentinel: false,
        },
      })
    );
  });

  it("sends the desktop row off-app and every other destination in-app", async () => {
    stubDb();

    const status = await onboardingService.getStatus(ORG_ID, USER_ID);

    for (const item of status.checklist) {
      if (item.href === undefined) {
        continue;
      }
      expect(
        item.external === true,
        `${item.id} external flag disagrees with its href`
      ).toBe(item.href.startsWith("http"));
    }
  });
});

describe("onboarding checklist — row set", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits every declared row, in spec order", async () => {
    stubDb();

    const status = await onboardingService.getStatus(ORG_ID, USER_ID);

    expect(status.checklist.map((item) => item.id)).toEqual([
      ChecklistItemId.CreateTeam,
      ChecklistItemId.CreateProject,
      ChecklistItemId.DownloadDesktop,
      ChecklistItemId.ConnectGitHub,
      ChecklistItemId.ConnectGoogle,
      ChecklistItemId.InviteMembers,
    ]);
  });

  it("derives two complete rows for a fresh workspace — the '2 of 5' the spec promises", async () => {
    stubDb({
      teamCount: 1,
      projectCount: 1,
      computeTarget: null,
      githubInstallation: null,
      googleIntegration: null,
      userCount: 1,
      invitesSentAt: null,
    });

    const status = await onboardingService.getStatus(ORG_ID, USER_ID);

    expect(
      status.checklist.filter((item) => item.completed).map((i) => i.id)
    ).toEqual([ChecklistItemId.CreateTeam, ChecklistItemId.CreateProject]);
  });

  it("keeps the GitHub and Desktop prerequisite rows the agent card used to restate", async () => {
    stubDb({
      githubInstallation: { id: "gh-1" },
      computeTarget: { id: "ct-1" },
    });

    const status = await onboardingService.getStatus(ORG_ID, USER_ID);
    const byId = new Map(status.checklist.map((item) => [item.id, item]));

    expect(byId.get(ChecklistItemId.ConnectGitHub)?.completed).toBe(true);
    expect(byId.get(ChecklistItemId.DownloadDesktop)?.completed).toBe(true);
  });
});
