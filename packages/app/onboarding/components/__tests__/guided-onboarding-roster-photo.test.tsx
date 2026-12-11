// @vitest-environment jsdom

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import type { User } from "@repo/api/src/types/user";
import { ApproverRole } from "@repo/api/src/types/user";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { foldOnboardingOrganizationMembers } from "../../lib/onboarding-organization-members";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";

vi.mock("@repo/design-system/components/ui/avatar", async (importOriginal) => {
  const { avatarImageMockModule } = await import(
    "@repo/app/test/mocks/avatar-image"
  );
  return avatarImageMockModule(importOriginal);
});

const SIGNER_ID = "user-signer";
const TEAMMATE_PHOTO = "https://img.example.test/rosa.png";
const ROSA_NAME = "Rosa";
const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

describe("Invite step roster renders teammate photos (ISS-12341)", () => {
  it("renders the photo the roster read carried", () => {
    renderRoster([rosa(TEAMMATE_PHOTO)]);

    expect(screen.getByText(ROSA_NAME)).not.toBeNull();
    expect(photoSources()).toEqual([TEAMMATE_PHOTO]);
  });

  it("renders no photo for a teammate the roster read has none for", () => {
    renderRoster([rosa(null)]);

    expect(screen.getByText(ROSA_NAME)).not.toBeNull();
    expect(photoSources()).toEqual([]);
  });

  it("renders the photo only for the teammate who has one", () => {
    renderRoster([
      rosa(TEAMMATE_PHOTO),
      makeUser({ avatarUrl: null, firstName: "Wes", id: "user-wes" }),
    ]);

    expect(screen.getByText(ROSA_NAME)).not.toBeNull();
    expect(screen.getByText("Wes")).not.toBeNull();
    expect(photoSources()).toEqual([TEAMMATE_PHOTO]);
  });
});

function rosa(avatarUrl: string | null): User {
  return makeUser({ avatarUrl, firstName: ROSA_NAME, id: "user-rosa" });
}

function renderRoster(users: readonly User[]) {
  const members = foldOnboardingOrganizationMembers(
    { status: "resolved", users: [...users, makeUser({ id: SIGNER_ID })] },
    SIGNER_ID
  );
  return render(
    <GuidedOnboardingDialog
      brand={<span>Closedloop.ai</span>}
      downloadHrefs={DOWNLOAD_HREFS}
      members={members}
      onComplete={vi.fn()}
      open
      phase={OnboardingPhase.InviteTeam}
    />
  );
}

function photoSources(): string[] {
  return Array.from(document.querySelectorAll("img")).map(
    (image) => image.getAttribute("src") ?? ""
  );
}

function makeUser({
  createdAt = "2025-06-01",
  ...overrides
}: Partial<Omit<User, "createdAt">> & {
  createdAt?: string;
  id: string;
}): User {
  return {
    active: true,
    avatarUrl: null,
    clerkId: `clerk-${overrides.id}`,
    createdAt: new Date(createdAt),
    email: `${overrides.id}@example.com`,
    firstName: "Given",
    githubUsername: null,
    lastName: null,
    linearId: null,
    organizationId: "org-1",
    phoneNumber: null,
    role: ApproverRole.Engineer,
    slackId: null,
    updatedAt: new Date(createdAt),
    ...overrides,
  };
}
