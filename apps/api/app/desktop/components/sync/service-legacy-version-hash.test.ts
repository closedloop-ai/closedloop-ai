/** ISS-10183: version identity resolves a legacy RAW contentHash. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return {
    ...databaseModuleMock(),
    Prisma: (await importOriginal<typeof import("@repo/database")>()).Prisma,
  };
});

vi.mock("@/app/compute-targets/service", async () => {
  const { computeTargetsModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return computeTargetsModuleMock();
});

vi.mock("@repo/observability/log", async () => {
  const { logModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return logModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return telemetryModuleMock();
});

vi.mock("@/app/agent-sessions/service/component-invocations", async () => {
  const { componentInvocationsModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return componentInvocationsModuleMock();
});

vi.mock("@/app/definition-registry/service", async () => {
  const { definitionRegistryModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return definitionRegistryModuleMock();
});

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const { searchIndexModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return searchIndexModuleMock(
    await importOriginal<typeof import("@/app/search/search-index-service")>()
  );
});

import {
  buildComponent,
  buildInput,
  installOwnedTarget,
  ORG_ID,
} from "@/__tests__/support/desktop/components/sync/service.test-harness";
import { mocks } from "@/__tests__/support/desktop/components/sync/service.test-mocks";
import { projectIndexKey } from "@/lib/index-key-projection";
import { componentIndexKeyProjectionGate } from "./component-index-key-telemetry";
import { desktopComponentsSyncService } from "./service";

/**
 * ISS-10183: a version row written before ISS-8069 sits under its RAW
 * over-budget `contentHash`. 300 two-byte characters fit the former 512-CHARACTER
 * wire cap and are 600 bytes, over `INDEX_KEY_MAX_BYTES`.
 */
const LEGACY_PRIMARY_HASH = "é".repeat(300);
const LEGACY_VARIANT_HASH = "ü".repeat(300);

type VersionFindManyArgs = {
  where: { contentHash?: { in?: string[] } };
};

/** The version table holds exactly `storedHashes`, under those keys. */
function storeVersionRowsUnder(...storedHashes: string[]) {
  mocks.versionFindMany.mockImplementation((args: VersionFindManyArgs) =>
    Promise.resolve(
      (args.where.contentHash?.in ?? [])
        .filter((hash) => storedHashes.includes(hash))
        .map((contentHash) => ({ contentHash }))
    )
  );
}

function primaryUpsertHash(): string | undefined {
  return mocks.versionUpsert.mock.calls[0]?.[0]?.where
    .organizationId_componentKind_componentKey_source_contentHash.contentHash;
}

function variantRowHashes(): string[] {
  return mocks.versionCreateMany.mock.calls.flatMap((call) =>
    call[0].data.map((row: { contentHash: string }) => row.contentHash)
  );
}

describe("desktopComponentsSyncService.sync — legacy RAW version contentHash (ISS-10183)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    componentIndexKeyProjectionGate.clear();
    installOwnedTarget();
  });

  it("upserts onto the version row stored under the RAW over-budget hash", async () => {
    storeVersionRowsUnder(LEGACY_PRIMARY_HASH);

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# Skill",
          contentHash: LEGACY_PRIMARY_HASH,
        }),
      ])
    );

    expect(mocks.versionUpsert).toHaveBeenCalledTimes(1);
    expect(primaryUpsertHash()).toBe(LEGACY_PRIMARY_HASH);
    // The inventory row carries the same spelling, so the `(kind, key,
    // contentHash)` join to its version row still matches.
    const componentUpsert = mocks.upsert.mock.calls[0]?.[0];
    expect(componentUpsert?.create.contentHash).toBe(LEGACY_PRIMARY_HASH);
    expect(componentUpsert?.update.contentHash).toBe(LEGACY_PRIMARY_HASH);
    expect(projectIndexKey(LEGACY_PRIMARY_HASH).value).not.toBe(
      LEGACY_PRIMARY_HASH
    );
    // The F1 stamp names the same row, or it raises P2025 after the writes.
    expect(
      mocks.versionUpdate.mock.calls[0]?.[0]?.where
        .organizationId_componentKind_componentKey_source_contentHash
        .contentHash
    ).toBe(LEGACY_PRIMARY_HASH);
    // The probe is scoped to this org's component tuple.
    expect(mocks.versionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG_ID,
          componentKind: "skill",
          componentKey: "my-skill",
          source: "",
        }),
      })
    );

    // A later sync of the same revision without its body still writes the
    // inventory under the RAW spelling its version row keeps (whitlockk review).
    mocks.upsert.mockClear();
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({ content: null, contentHash: LEGACY_PRIMARY_HASH }),
      ])
    );
    expect(mocks.upsert.mock.calls[0]?.[0]?.update.contentHash).toBe(
      LEGACY_PRIMARY_HASH
    );
  });

  it("re-observes a variant on the version row stored under its RAW over-budget hash", async () => {
    storeVersionRowsUnder(LEGACY_VARIANT_HASH);

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# Skill",
          contentHash: "hash-primary",
          variants: [
            {
              contentHash: LEGACY_VARIANT_HASH,
              content: "# Old",
              format: "md",
            },
          ],
        }),
      ])
    );

    expect(variantRowHashes()).toEqual([LEGACY_VARIANT_HASH]);
  });

  it("prefers the projected row when both spellings exist", async () => {
    const projected = projectIndexKey(LEGACY_PRIMARY_HASH).value;
    storeVersionRowsUnder(LEGACY_PRIMARY_HASH, projected);

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# Skill",
          contentHash: LEGACY_PRIMARY_HASH,
        }),
      ])
    );

    expect(primaryUpsertHash()).toBe(projected);
  });

  it("creates a new over-budget revision under its projection", async () => {
    storeVersionRowsUnder();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# Skill",
          contentHash: LEGACY_PRIMARY_HASH,
        }),
      ])
    );

    expect(primaryUpsertHash()).toBe(
      projectIndexKey(LEGACY_PRIMARY_HASH).value
    );
  });

  it("does not adopt a stored projection a wire value merely spells (replay guard)", async () => {
    const projected = projectIndexKey(LEGACY_PRIMARY_HASH).value;
    storeVersionRowsUnder(projected);

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({ content: "# Skill", contentHash: projected }),
      ])
    );

    // A projected-shaped wire value is a replay: it is re-projected, never
    // written onto the row its text names.
    expect(primaryUpsertHash()).toBe(projectIndexKey(projected).value);
    expect(mocks.versionFindMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ select: { contentHash: true } })
    );
  });

  it("pays no version probe for ordinary in-budget hashes", async () => {
    storeVersionRowsUnder();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# Skill",
          contentHash: "a".repeat(64),
          variants: [
            { contentHash: "b".repeat(64), content: "# Old", format: null },
          ],
        }),
      ])
    );

    expect(mocks.versionFindMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ select: { contentHash: true } })
    );
  });
});
