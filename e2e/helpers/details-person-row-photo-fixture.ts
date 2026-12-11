import { expect, type Locator, type Page } from "@playwright/test";
import type { BasicUser } from "@repo/api/src/types/user";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  expectPersonPhotoFellBack,
  expectPersonPhotoLoaded,
  installCountedPhotoRoutes,
  type PhotoRouteCounts,
} from "./person-photo-evidence";

export const DETAILS_OWNER_NAME = "Ada Lovelace";
export const DETAILS_OWNER_INITIALS = "A";
export const DETAILS_CREATOR_NAME = "Grace Hopper";
export const DETAILS_CREATOR_INITIALS = "G";

export const DETAILS_OWNER_PHOTO_URL =
  "https://img.clerk.com/iss-12341-owner.png";
export const DETAILS_CREATOR_PHOTO_URL =
  "https://img.clerk.com/iss-12341-creator.png";
export const DETAILS_OWNER_FAILED_PHOTO_URL =
  "https://img.clerk.com/iss-12341-owner-failed.png";
export const DETAILS_CREATOR_FAILED_PHOTO_URL =
  "https://img.clerk.com/iss-12341-creator-failed.png";

export const DetailsPhotoState = {
  Failed: "failed",
  Loadable: "loadable",
} as const;
export type DetailsPhotoState =
  (typeof DetailsPhotoState)[keyof typeof DetailsPhotoState];

export function installDetailsPersonPhotoRoutes(
  page: Page
): Promise<PhotoRouteCounts> {
  return installCountedPhotoRoutes(page, {
    failed: [DETAILS_OWNER_FAILED_PHOTO_URL, DETAILS_CREATOR_FAILED_PHOTO_URL],
    loadable: [DETAILS_OWNER_PHOTO_URL, DETAILS_CREATOR_PHOTO_URL],
  });
}

export function detailsOwnerFixture(state: DetailsPhotoState): BasicUser {
  return {
    avatarUrl:
      state === DetailsPhotoState.Loadable
        ? DETAILS_OWNER_PHOTO_URL
        : DETAILS_OWNER_FAILED_PHOTO_URL,
    email: "ada@example.test",
    firstName: "Ada",
    id: "iss-12341-owner",
    lastName: "Lovelace",
  };
}

export function detailsCreatorFixture(state: DetailsPhotoState): BasicUser {
  return {
    avatarUrl:
      state === DetailsPhotoState.Loadable
        ? DETAILS_CREATOR_PHOTO_URL
        : DETAILS_CREATOR_FAILED_PHOTO_URL,
    email: "grace@example.test",
    firstName: "Grace",
    id: "iss-12341-creator",
    lastName: "Hopper",
  };
}

export function detailsRow(panel: Locator, fieldId: DetailsFieldId): Locator {
  return panel.locator(`[data-details-field="${fieldId}"] > :last-child`);
}

export async function expectDetailsPersonPhotosLoaded(
  panel: Locator
): Promise<void> {
  for (const row of [
    {
      initials: DETAILS_OWNER_INITIALS,
      name: DETAILS_OWNER_NAME,
      photoUrl: DETAILS_OWNER_PHOTO_URL,
      value: detailsRow(panel, DetailsFieldId.Owner),
    },
    {
      initials: DETAILS_CREATOR_INITIALS,
      name: DETAILS_CREATOR_NAME,
      photoUrl: DETAILS_CREATOR_PHOTO_URL,
      value: detailsRow(panel, DetailsFieldId.CreatedBy),
    },
  ]) {
    await expectPersonPhotoLoaded(row.value, row);
  }
}

export async function expectDetailsPersonPhotosFellBack(
  panel: Locator,
  counts: PhotoRouteCounts
): Promise<void> {
  await expect.poll(() => counts.failed).toBeGreaterThanOrEqual(2);
  for (const row of [
    {
      initials: DETAILS_OWNER_INITIALS,
      name: DETAILS_OWNER_NAME,
      value: detailsRow(panel, DetailsFieldId.Owner),
    },
    {
      initials: DETAILS_CREATOR_INITIALS,
      name: DETAILS_CREATOR_NAME,
      value: detailsRow(panel, DetailsFieldId.CreatedBy),
    },
  ]) {
    await expectPersonPhotoFellBack(row.value, row);
  }
}

export const DETAILS_SESSION_UPLOADER: BasicUser = {
  avatarUrl: null,
  email: "sam@example.test",
  firstName: "Sam",
  id: "iss-12251-uploader",
  lastName: "Uploader",
};
