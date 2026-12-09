import { createHash } from "node:crypto";
import {
  embeddedBodyDigest,
  harnessEmbeddedDefinitionBody,
} from "@repo/api/src/agent-component-embedded-body";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => {
  const { Prisma } = await importOriginal<typeof import("@repo/database")>();
  const { databaseModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return { ...databaseModuleMock(), Prisma };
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
  COMPUTE_TARGET_ID,
  installOwnedTarget,
  ORG_ID,
} from "@/__tests__/support/desktop/components/sync/service.test-harness";
import { mocks } from "@/__tests__/support/desktop/components/sync/service.test-mocks";
import { createFakeDelegate } from "@/__tests__/support/prisma-write-semantics.test-fixtures";
import { desktopComponentsSyncService } from "./service";

const KIND = AgentComponentKind.Skill;
const BODY = "# Review\n\nReview carefully.\n";
const WHOLE_FILE = `---\nname: review\ndescription: Review code\n---\n\n${BODY}`;
const RAW_HASH = createHash("sha256").update(WHOLE_FILE).digest("hex");
const BODY_HASH = embeddedBodyDigest(
  harnessEmbeddedDefinitionBody(WHOLE_FILE),
  KIND
);
const REAL_CONTENT = "# A different retained revision\n";
const REAL_HASH = createHash("sha256").update(REAL_CONTENT).digest("hex");

describe("ISS-14365: component sync omits only proven body-twin variants", () => {
  beforeEach(() => {
    installOwnedTarget();
  });

  it.each([false, true])(
    "uses the primary in the same payload without a stored-sibling read, receipts=%s",
    async (recorded) => {
      const record = vi.fn().mockResolvedValue(undefined);
      const result = await desktopComponentsSyncService.sync(
        buildInput([
          buildComponent({
            componentKind: KIND,
            componentKey: "review",
            content: WHOLE_FILE,
            contentHash: RAW_HASH,
            variants: [
              { content: BODY, contentHash: BODY_HASH, format: null },
              { content: REAL_CONTENT, contentHash: REAL_HASH, format: null },
            ],
          }),
        ]),
        recorded ? record : undefined
      );
      expect(result.ok).toBe(true);
      expect(writtenVariantHashes()).toEqual([REAL_HASH]);
      expect(mocks.versionUpsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ contentHash: RAW_HASH }),
        })
      );
      expect(mocks.upsert).toHaveBeenCalledTimes(1);
      expect(mocks.versionFindMany).not.toHaveBeenCalled();
      expect(mocks.relinkActiveForComputeTarget).toHaveBeenCalledWith({
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
      });
      expect(record).toHaveBeenCalledTimes(recorded ? 2 : 0);
    }
  );

  it("uses a verified whole-file sibling carried as another variant", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          variants: [
            { content: BODY, contentHash: BODY_HASH, format: null },
            { content: WHOLE_FILE, contentHash: RAW_HASH, format: null },
          ],
        }),
      ])
    );
    expect(writtenVariantHashes()).toEqual([RAW_HASH]);
    expect(mocks.versionFindMany).not.toHaveBeenCalled();
  });

  it("uses a stored sibling and isolates proof by organization and component key", async () => {
    const stored = createFakeDelegate([
      storedWholeFile(),
      storedWholeFile({ organizationId: "other-org", componentKey: "foreign" }),
    ]);
    mocks.versionFindMany.mockImplementation((...args: unknown[]) =>
      Reflect.apply(stored.findMany, undefined, args)
    );
    const result = await desktopComponentsSyncService.sync(
      buildInput(
        ["review", "foreign"].map((componentKey) =>
          buildComponent({
            externalId: `skill::${componentKey}`,
            componentKind: KIND,
            componentKey,
            variants: [{ content: BODY, contentHash: BODY_HASH, format: null }],
          })
        )
      )
    );
    expect(result.ok).toBe(true);
    expect(writtenVariantHashes()).toEqual([BODY_HASH]);
    expect(
      mocks.versionCreateMany.mock.calls[0]?.[0].data[0].componentKey
    ).toBe("foreign");
    expect(mocks.versionFindMany).toHaveBeenCalledTimes(2);
  });

  it.each([
    { source: "authored" },
    { componentKind: AgentComponentKind.Command },
    { content: "[REDACTED:ghp]" },
  ])("does not infer sibling proof from %j", async (overrides) => {
    const stored = createFakeDelegate([storedWholeFile(overrides)]);
    mocks.versionFindMany.mockImplementation((...args: unknown[]) =>
      Reflect.apply(stored.findMany, undefined, args)
    );
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          variants: [{ content: BODY, contentHash: BODY_HASH, format: null }],
        }),
      ])
    );
    expect(writtenVariantHashes()).toEqual([BODY_HASH]);
  });

  it.each([false, true])(
    "stops reading a proven family's history, payloadProof=%s",
    async (payloadProof) => {
      const stored = createFakeDelegate(
        Array.from({ length: 200 }, (_, index) =>
          storedWholeFile({
            id: String(index).padStart(4, "0"),
            content: index === 0 ? WHOLE_FILE : "Unverifiable fragment",
            contentHash: index === 0 ? RAW_HASH : `fragment-${index}`,
          })
        )
      );
      mocks.versionFindMany.mockImplementation(
        async (args: { take: number }) => {
          const page: Record<string, unknown>[] = await Reflect.apply(
            stored.findMany,
            undefined,
            [args]
          );
          return page.slice(0, args.take);
        }
      );
      const result = await desktopComponentsSyncService.sync(
        buildInput(
          ["review", "foreign"].map((componentKey) =>
            buildComponent({
              externalId: `skill::${componentKey}`,
              componentKind: KIND,
              componentKey,
              ...(payloadProof && componentKey === "review"
                ? { content: WHOLE_FILE, contentHash: RAW_HASH }
                : {}),
              variants: [
                { content: BODY, contentHash: BODY_HASH, format: null },
              ],
            })
          )
        )
      );
      expect(result.ok).toBe(true);
      expect(writtenVariantHashes()).toEqual([BODY_HASH]);
      expect(mocks.versionFindMany).toHaveBeenCalledTimes(payloadProof ? 2 : 3);
      expect(
        mocks.versionFindMany.mock.calls[payloadProof ? 1 : 2]?.[0].where.OR
      ).toEqual([
        {
          organizationId: ORG_ID,
          componentKind: KIND,
          componentKey: "foreign",
          source: "",
        },
      ]);
    }
  );

  it("keeps a family until every candidate has proof, including on a later page", async () => {
    const secondBody = BODY.replace(
      "Review carefully.",
      "Review a second revision."
    );
    const secondWhole = WHOLE_FILE.replace(
      "Review carefully.",
      "Review a second revision."
    );
    const secondHash = embeddedBodyDigest(secondBody, KIND);
    const stored = createFakeDelegate(
      Array.from({ length: 101 }, (_, index) =>
        storedWholeFile({
          id: String(index).padStart(4, "0"),
          content: index === 100 ? secondWhole : "Unverifiable fragment",
          contentHash:
            index === 100
              ? createHash("sha256").update(secondWhole).digest("hex")
              : `fragment-${index}`,
        })
      )
    );
    mocks.versionFindMany.mockImplementation(async (args: { take: number }) => {
      const page: Record<string, unknown>[] = await Reflect.apply(
        stored.findMany,
        undefined,
        [args]
      );
      return page.slice(0, args.take);
    });
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          content: WHOLE_FILE,
          contentHash: RAW_HASH,
          variants: [
            { content: BODY, contentHash: BODY_HASH, format: null },
            { content: secondBody, contentHash: secondHash, format: null },
          ],
        }),
      ])
    );
    expect(result.ok).toBe(true);
    expect(mocks.versionCreateMany).not.toHaveBeenCalled();
    expect(mocks.versionFindMany).toHaveBeenCalledTimes(3);
  });

  it("reads stored proof outside the receipt transaction and still records an all-filtered variant batch", async () => {
    const runTransaction = mocks.withDb.tx.getMockImplementation();
    if (!runTransaction) {
      throw new Error("Missing transaction fixture");
    }
    let activeTransactions = 0;
    mocks.withDb.tx.mockImplementation(async (...args: unknown[]) => {
      activeTransactions += 1;
      try {
        return await Reflect.apply(runTransaction, undefined, args);
      } finally {
        activeTransactions -= 1;
      }
    });
    const scannedInTransaction: boolean[] = [];
    mocks.versionFindMany.mockImplementation(() => {
      scannedInTransaction.push(activeTransactions > 0);
      return Promise.resolve([storedWholeFile()]);
    });
    const record = vi.fn().mockResolvedValue(undefined);
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          variants: [{ content: BODY, contentHash: BODY_HASH, format: null }],
        }),
      ]),
      record
    );
    expect(result.ok).toBe(true);
    expect(scannedInTransaction).toEqual([false, false]);
    expect(mocks.versionCreateMany).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it.each(["usage", "invocation", "inventory"] as const)(
    "writes a proven body twin a stored %s row still names (whitlockk)",
    async (reference) => {
      const named = {
        usage: mocks.usageFindFirst,
        invocation: mocks.invocationFindFirst,
        inventory: mocks.componentFindFirst,
      }[reference];
      named.mockResolvedValue({ id: "reference" });
      const result = await desktopComponentsSyncService.sync(
        buildInput([
          buildComponent({
            componentKind: KIND,
            componentKey: "review",
            content: WHOLE_FILE,
            contentHash: RAW_HASH,
            variants: [{ content: BODY, contentHash: BODY_HASH, format: null }],
          }),
        ])
      );
      expect(result.ok).toBe(true);
      expect(writtenVariantHashes()).toEqual([BODY_HASH]);
    }
  );

  it("asks the reference check about the body twin's own digest", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          content: WHOLE_FILE,
          contentHash: RAW_HASH,
          variants: [{ content: BODY, contentHash: BODY_HASH, format: null }],
        }),
      ])
    );
    expect(mocks.usageFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          componentKind: KIND,
          session: { artifact: { organizationId: ORG_ID } },
          OR: expect.arrayContaining([
            {
              componentVersionHash: {
                in: expect.arrayContaining([BODY_HASH]),
              },
            },
          ]),
        }),
      })
    );
  });

  it("omits an unreferenced whole-file fingerprint twin of the primary (ISS-14364)", async () => {
    const fingerprint = usageScopeHashForContent(WHOLE_FILE, KIND);
    if (!fingerprint) {
      throw new Error("Fixture must have a definition fingerprint");
    }
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          content: WHOLE_FILE,
          contentHash: RAW_HASH,
          variants: [
            { content: WHOLE_FILE, contentHash: fingerprint, format: null },
            { content: REAL_CONTENT, contentHash: REAL_HASH, format: null },
          ],
        }),
      ])
    );
    expect(result.ok).toBe(true);
    expect(writtenVariantHashes()).toEqual([REAL_HASH]);
  });

  it("keeps a fingerprint-keyed variant whose content is not the proving file", async () => {
    const fingerprint = usageScopeHashForContent(WHOLE_FILE, KIND);
    if (!fingerprint) {
      throw new Error("Fixture must have a definition fingerprint");
    }
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          content: WHOLE_FILE,
          contentHash: RAW_HASH,
          variants: [
            {
              content: "[REDACTED:ghp]",
              contentHash: fingerprint,
              format: null,
            },
          ],
        }),
      ])
    );
    expect(writtenVariantHashes()).toEqual([fingerprint]);
  });

  it("keeps an already-stored unprovable variant without re-reading its family history", async () => {
    const redactedHash = createHash("sha256")
      .update("secret body")
      .digest("hex");
    const stored = createFakeDelegate([
      storedWholeFile({
        id: "stored-redacted",
        content: "[REDACTED:ghp]",
        contentHash: redactedHash,
      }),
    ]);
    mocks.versionFindMany.mockImplementation((...args: unknown[]) =>
      Reflect.apply(stored.findMany, undefined, args)
    );
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          variants: [
            {
              content: "[REDACTED:ghp]",
              contentHash: redactedHash,
              format: null,
            },
          ],
        }),
      ])
    );
    expect(result.ok).toBe(true);
    expect(writtenVariantHashes()).toEqual([redactedHash]);
    expect(mocks.versionFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.versionFindMany.mock.calls[0]?.[0].select).not.toHaveProperty(
      "content"
    );
  });

  it("accepts an old payload without variants and keeps its primary unchanged", async () => {
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: KIND,
          componentKey: "review",
          content: BODY,
          contentHash: BODY_HASH,
        }),
      ])
    );
    expect(result.ok).toBe(true);
    expect(mocks.versionUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ contentHash: BODY_HASH }),
      })
    );
    expect(mocks.versionCreateMany).not.toHaveBeenCalled();
    expect(mocks.versionFindMany).not.toHaveBeenCalled();
  });
});

function writtenVariantHashes(): string[] {
  return mocks.versionCreateMany.mock.calls.flatMap(([args]) =>
    args.data.map((row: { contentHash: string }) => row.contentHash)
  );
}

function storedWholeFile(overrides: Record<string, unknown> = {}) {
  return {
    id: "stored-revision",
    organizationId: ORG_ID,
    componentKind: KIND,
    componentKey: "review",
    source: "",
    contentHash: RAW_HASH,
    content: WHOLE_FILE,
    ...overrides,
  };
}
