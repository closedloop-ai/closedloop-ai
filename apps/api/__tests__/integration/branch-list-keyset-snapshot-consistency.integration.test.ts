import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readKeysetIds,
  readKeysetPage,
} from "@/__tests__/support/branches/branch-list-keyset.test-helpers";
import {
  NOW,
  SEED_BRANCHES,
  seedCorpus,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";

const seam = vi.hoisted(() => ({
  beforeHydration: undefined as (() => Promise<void>) | undefined,
}));

vi.mock(
  "@/app/branches/branch-read-service/persisted-row-read",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@/app/branches/branch-read-service/persisted-row-read")
      >();
    return {
      ...original,
      getBranchRowsById: async (
        ...args: Parameters<typeof original.getBranchRowsById>
      ) => {
        await seam.beforeHydration?.();
        return original.getBranchRowsById(...args);
      },
    };
  }
);

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

const PAGE_LIMIT = 3;

function deleteBranch(artifactId: string) {
  return withDb((db) =>
    db.artifact.delete({ where: { id: artifactId }, select: { id: true } })
  );
}

describeIfDb("Branch keyset page and hydration share one snapshot", () => {
  afterEach(async () => {
    seam.beforeHydration = undefined;
    vi.useRealTimers();
    await committedOrganizations.cleanup();
  });

  it("returns every paged row under its total when a selected branch is deleted between the id read and hydration", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const paged = await readKeysetIds(organizationId, { limit: PAGE_LIMIT });
    const deletedId = paged.ids.at(-1) ?? "";
    let release: (() => void) | undefined;
    const reached = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mutation = reached.then(() => deleteBranch(deletedId));
    let hydrations = 0;
    seam.beforeHydration = async () => {
      hydrations += 1;
      release?.();
      await mutation;
    };

    const page = await readKeysetPage(organizationId, { limit: PAGE_LIMIT });

    await expect(
      withDb((db) =>
        db.artifact.findFirst({
          where: { id: deletedId },
          select: { id: true },
        })
      )
    ).resolves.toBeNull();
    expect(hydrations).toBe(1);
    expect(paged.ids).toHaveLength(PAGE_LIMIT);
    expect(page.items.map((item) => item.id)).toEqual(paged.ids);
    expect(page.total).toBe(paged.total);
    expect(page.hasMore).toBe(true);
  });
});
