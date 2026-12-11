import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app";
import {
  installOpenExternalSpy,
  openedUrls,
} from "./helpers/open-external-spy";

const STAGE_ORIGIN = "https://app.stage.example";
const STAGE_ARTIFACT_URL = `${STAGE_ORIGIN}/acme/issues/ISS-4898`;
const NEIGHBOUR_ORIGIN_URL = "https://evil.stage.example/acme/issues/X";
const DEPLOYMENT_PREVIEW_URL = "https://preview-abc123.vercel.app/";
const HTTP_SITE_URL = "http://example.com/docs";

test.describe("Renderer external-link guard", () => {
  test("opens any http(s) link in the system browser", async () => {
    test.setTimeout(120_000);

    const { app, page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "iss-4898-external-open-",
    });

    try {
      await installOpenExternalSpy(app);

      for (const url of [
        STAGE_ARTIFACT_URL,
        NEIGHBOUR_ORIGIN_URL,
        DEPLOYMENT_PREVIEW_URL,
        HTTP_SITE_URL,
      ]) {
        await requestExternalOpen(page, url);
        await expect
          .poll(() => openedUrls(app), { timeout: 10_000 })
          .toContain(url);
      }

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});

function requestExternalOpen(page: Page, url: string): Promise<void> {
  return page.evaluate((target) => {
    window.open(target, "_blank", "noreferrer");
  }, url);
}
