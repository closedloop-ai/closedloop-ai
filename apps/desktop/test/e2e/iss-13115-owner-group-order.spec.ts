import { expect, test } from "@playwright/test";
import { EXPECTED_ASCENDING_OWNER_ORDER } from "../../../../e2e/helpers/owner-group-order-fixture.ts";
import {
  expectOwnerBands,
  ownerBandOrder,
} from "../../../../e2e/helpers/owner-group-order-ui.ts";
import { gotoHash } from "./helpers/desktop-app";
import {
  OWNER_ORDER_DESKTOP_TIMEOUT_MS,
  withOwnerOrderListsApp,
  withOwnerOrderProjectApp,
} from "./helpers/owner-group-order-desktop";
import { projectPath } from "./helpers/projects-parity-cloud";

const SERVER_GROUPED_LISTS = [
  { name: "Documents", hash: "/documents", profileId: "owner-order-documents" },
  { name: "Issues", hash: "/issues", profileId: "owner-order-issues" },
] as const;

for (const list of SERVER_GROUPED_LISTS) {
  test(`ISS-13115 AC-1 AC-2 AC-4 AC-5 AC-12 Desktop ${list.name} Owner bands run A-Z by name with Unassigned last, and keep that order on reload`, async () => {
    test.setTimeout(180_000);
    await withOwnerOrderListsApp(list.profileId, async (page) => {
      await gotoHash(page, `${list.hash}?group=owner&range=all`);
      await expectOwnerBands(page, OWNER_ORDER_DESKTOP_TIMEOUT_MS);

      await page.reload();
      await expectOwnerBands(page, OWNER_ORDER_DESKTOP_TIMEOUT_MS);
    });
  });
}

test("ISS-13115 AC-3 Desktop Issues keeps an explicitly chosen Ascending owner order", async () => {
  test.setTimeout(180_000);
  await withOwnerOrderListsApp("owner-order-issues-asc", async (page) => {
    await gotoHash(page, "/issues?group=owner&groupOrder=asc&range=all");
    await expect
      .poll(() => ownerBandOrder(page), {
        timeout: OWNER_ORDER_DESKTOP_TIMEOUT_MS,
      })
      .toEqual([...EXPECTED_ASCENDING_OWNER_ORDER]);
  });
});

test("ISS-13115 AC-1 AC-4 AC-5 AC-12 Desktop Project Detail Owner bands run A-Z by name with Unassigned last", async () => {
  test.setTimeout(180_000);
  await withOwnerOrderProjectApp("owner-order-project", async (page) => {
    await gotoHash(page, `${projectPath}?group=owner`);
    await expectOwnerBands(page, OWNER_ORDER_DESKTOP_TIMEOUT_MS);
  });
});
