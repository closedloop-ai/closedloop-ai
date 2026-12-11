import { expect, type Locator, type Page } from "@playwright/test";
import { AVATAR_IMAGE_BODY } from "./branch-owner-avatar-fixture";

export type PhotoRouteCounts = {
  failed: number;
  loadable: number;
  requestsFor: (url: string) => number;
};

export async function installCountedPhotoRoutes(
  page: Page,
  urls: { failed: readonly string[]; loadable: readonly string[] }
): Promise<PhotoRouteCounts> {
  const perUrl = new Map<string, number>();
  const counts: PhotoRouteCounts = {
    failed: 0,
    loadable: 0,
    requestsFor: (url) => perUrl.get(url) ?? 0,
  };
  for (const url of urls.loadable) {
    await page.route(url, async (route) => {
      counts.loadable += 1;
      perUrl.set(url, (perUrl.get(url) ?? 0) + 1);
      await route.fulfill({
        body: AVATAR_IMAGE_BODY,
        contentType: "image/svg+xml",
      });
    });
  }
  for (const url of urls.failed) {
    await page.route(url, async (route) => {
      counts.failed += 1;
      perUrl.set(url, (perUrl.get(url) ?? 0) + 1);
      await route.fulfill({ body: "", status: 404 });
    });
  }
  return counts;
}

export async function expectPersonPhotoLoaded(
  row: Locator,
  person: { initials: string; name: string; photoUrl: string }
): Promise<void> {
  await expect(row.getByText(person.name, { exact: true })).toBeVisible();
  const photo = row.locator('img[data-slot="avatar-image"]');
  await expect(photo).toHaveAttribute("src", person.photoUrl);
  await expect
    .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(row.getByText(person.initials, { exact: true })).toHaveCount(0);
}

export async function expectPersonPhotoFellBack(
  row: Locator,
  person: { initials: string; name: string }
): Promise<void> {
  await expect(row.getByText(person.initials, { exact: true })).toBeVisible();
  await expect(row.getByText(person.name, { exact: true })).toBeVisible();
  await expect(row.locator("img")).toHaveCount(0);
}
