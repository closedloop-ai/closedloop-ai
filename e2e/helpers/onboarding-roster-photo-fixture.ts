import { expect, type Locator, type Page } from "@playwright/test";
import type { User } from "@repo/api/src/types/user";
import { currentUser } from "./mock-users";
import {
  expectPersonPhotoFellBack,
  expectPersonPhotoLoaded,
  installCountedPhotoRoutes,
  type PhotoRouteCounts,
} from "./person-photo-evidence";

export const ROSTER_EYEBROW = "Your team is already here";

export const ROSTER_FIRST_NAME = "Rosa Parks";
export const ROSTER_FIRST_INITIALS = "R";
export const ROSTER_SECOND_NAME = "Wes Montgomery";
export const ROSTER_SECOND_INITIALS = "W";

export const ROSTER_FIRST_PHOTO_URL =
  "https://img.clerk.com/iss-12341-roster-first.png";
export const ROSTER_SECOND_PHOTO_URL =
  "https://img.clerk.com/iss-12341-roster-second.png";
export const ROSTER_FIRST_FAILED_PHOTO_URL =
  "https://img.clerk.com/iss-12341-roster-first-failed.png";
export const ROSTER_SECOND_FAILED_PHOTO_URL =
  "https://img.clerk.com/iss-12341-roster-second-failed.png";

export const RosterPhotoState = {
  Failed: "failed",
  Loadable: "loadable",
} as const;
export type RosterPhotoState =
  (typeof RosterPhotoState)[keyof typeof RosterPhotoState];

export function installRosterPhotoRoutes(
  page: Page
): Promise<PhotoRouteCounts> {
  return installCountedPhotoRoutes(page, {
    failed: [ROSTER_FIRST_FAILED_PHOTO_URL, ROSTER_SECOND_FAILED_PHOTO_URL],
    loadable: [ROSTER_FIRST_PHOTO_URL, ROSTER_SECOND_PHOTO_URL],
  });
}

export function rosterUsersPayload(
  state: RosterPhotoState,
  signer: User
): User[] {
  return [
    signer,
    currentUser({
      avatarUrl:
        state === RosterPhotoState.Loadable
          ? ROSTER_FIRST_PHOTO_URL
          : ROSTER_FIRST_FAILED_PHOTO_URL,
      createdAt: new Date("2024-01-02T00:00:00.000Z"),
      firstName: "Rosa",
      id: "iss-12341-roster-first",
      lastName: "Parks",
    }),
    currentUser({
      avatarUrl:
        state === RosterPhotoState.Loadable
          ? ROSTER_SECOND_PHOTO_URL
          : ROSTER_SECOND_FAILED_PHOTO_URL,
      createdAt: new Date("2024-01-03T00:00:00.000Z"),
      firstName: "Wes",
      id: "iss-12341-roster-second",
      lastName: "Montgomery",
    }),
  ];
}

export function rosterChip(dialog: Locator, name: string): Locator {
  return dialog.getByText(name, { exact: true }).locator("..");
}

export async function expectRosterPhotosLoaded(dialog: Locator): Promise<void> {
  await expect(dialog.getByText(ROSTER_EYEBROW)).toBeVisible();
  for (const member of [
    {
      initials: ROSTER_FIRST_INITIALS,
      name: ROSTER_FIRST_NAME,
      photoUrl: ROSTER_FIRST_PHOTO_URL,
    },
    {
      initials: ROSTER_SECOND_INITIALS,
      name: ROSTER_SECOND_NAME,
      photoUrl: ROSTER_SECOND_PHOTO_URL,
    },
  ]) {
    const chip = rosterChip(dialog, member.name);
    await expect(chip).toHaveCount(1);
    await expectPersonPhotoLoaded(chip, member);
  }
}

export async function expectRosterPhotosFellBack(
  dialog: Locator,
  counts: PhotoRouteCounts
): Promise<void> {
  await expect(dialog.getByText(ROSTER_EYEBROW)).toBeVisible();
  for (const member of [
    {
      initials: ROSTER_FIRST_INITIALS,
      name: ROSTER_FIRST_NAME,
      photoUrl: ROSTER_FIRST_FAILED_PHOTO_URL,
    },
    {
      initials: ROSTER_SECOND_INITIALS,
      name: ROSTER_SECOND_NAME,
      photoUrl: ROSTER_SECOND_FAILED_PHOTO_URL,
    },
  ]) {
    await expect
      .poll(() => counts.requestsFor(member.photoUrl))
      .toBeGreaterThanOrEqual(1);
    const chip = rosterChip(dialog, member.name);
    await expect(chip).toHaveCount(1);
    await expectPersonPhotoFellBack(chip, member);
  }
}
