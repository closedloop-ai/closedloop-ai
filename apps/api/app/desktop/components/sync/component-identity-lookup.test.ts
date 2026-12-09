import { describe, expect, it, vi } from "vitest";
import {
  INDEX_KEY_MAX_BYTES,
  projectIndexKey,
} from "@/lib/index-key-projection";
import {
  resolveStoredComponentIdentity,
  type SyncedComponent,
} from "./component-identity-lookup";

const COMPUTE_TARGET_ID = "target-identity-1";
const OVER_BUDGET_EXTERNAL_ID = "e".repeat(INDEX_KEY_MAX_BYTES + 1);
const PROJECTED_EXTERNAL_ID = projectIndexKey(OVER_BUDGET_EXTERNAL_ID).value;

function buildComponent(
  overrides: Partial<SyncedComponent> = {}
): SyncedComponent {
  return {
    externalId: "skill::my-skill",
    componentKind: "skill",
    componentKey: "my-skill",
    contentHash: null,
    content: null,
    ...overrides,
  } as SyncedComponent;
}

function storeHolding(
  rows: ReadonlyArray<{
    componentKind: string;
    externalComponentId: string;
    componentKey: string | null;
  }>
) {
  const findUnique = vi.fn(
    (args: {
      where: {
        computeTargetId_componentKind_externalComponentId: {
          componentKind: string;
          externalComponentId: string;
        };
      };
    }) => {
      const asked =
        args.where.computeTargetId_componentKind_externalComponentId;
      return Promise.resolve(
        rows.find(
          (row) =>
            row.componentKind === asked.componentKind &&
            row.externalComponentId === asked.externalComponentId
        ) ?? null
      );
    }
  );
  return { db: { agentComponent: { findUnique } } as never, findUnique };
}

describe("resolveStoredComponentIdentity", () => {
  it("adopts the identity a legacy row is ALREADY stored under", async () => {
    const legacy = {
      componentKind: "skill",
      externalComponentId: OVER_BUDGET_EXTERNAL_ID,
      componentKey: "legacy-key",
    };
    const { db } = storeHolding([legacy]);

    const identity = await resolveStoredComponentIdentity(
      db,
      COMPUTE_TARGET_ID,
      buildComponent({ externalId: OVER_BUDGET_EXTERNAL_ID })
    );

    expect(identity).toEqual(legacy);
  });

  it("keeps the legacy row's componentKey, so its version history is not re-keyed", async () => {
    const { db } = storeHolding([
      {
        componentKind: "skill",
        externalComponentId: OVER_BUDGET_EXTERNAL_ID,
        componentKey: "stored-under-this",
      },
    ]);

    const identity = await resolveStoredComponentIdentity(
      db,
      COMPUTE_TARGET_ID,
      buildComponent({
        externalId: OVER_BUDGET_EXTERNAL_ID,
        componentKey: "whatever-the-payload-says",
      })
    );

    expect(identity.componentKey).toBe("stored-under-this");
  });

  it("falls back to the PROJECTED identity when no row exists yet", async () => {
    const { db, findUnique } = storeHolding([]);

    const identity = await resolveStoredComponentIdentity(
      db,
      COMPUTE_TARGET_ID,
      buildComponent({ externalId: OVER_BUDGET_EXTERNAL_ID })
    );

    expect(identity.externalComponentId).toBe(PROJECTED_EXTERNAL_ID);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it("prefers a PROJECTED row over a legacy raw row when both exist", async () => {
    const { db } = storeHolding([
      {
        componentKind: "skill",
        externalComponentId: PROJECTED_EXTERNAL_ID,
        componentKey: "current",
      },
      {
        componentKind: "skill",
        externalComponentId: OVER_BUDGET_EXTERNAL_ID,
        componentKey: "legacy",
      },
    ]);

    const identity = await resolveStoredComponentIdentity(
      db,
      COMPUTE_TARGET_ID,
      buildComponent({ externalId: OVER_BUDGET_EXTERNAL_ID })
    );

    expect(identity.componentKey).toBe("current");
  });

  it("probes when only componentKey bound, and adopts the stored key", async () => {
    const { db, findUnique } = storeHolding([
      {
        componentKind: "skill",
        externalComponentId: "skill::my-skill",
        componentKey: "stored-under-this",
      },
    ]);

    const identity = await resolveStoredComponentIdentity(
      db,
      COMPUTE_TARGET_ID,
      buildComponent({ componentKey: "\u00e9".repeat(INDEX_KEY_MAX_BYTES) })
    );

    expect(findUnique).toHaveBeenCalled();
    expect(identity.componentKey).toBe("stored-under-this");
  });

  it("issues NO read at all for an identity inside the byte budget", async () => {
    const { db, findUnique } = storeHolding([]);

    const identity = await resolveStoredComponentIdentity(
      db,
      COMPUTE_TARGET_ID,
      buildComponent()
    );

    expect(findUnique).not.toHaveBeenCalled();
    expect(identity).toEqual({
      componentKind: "skill",
      externalComponentId: "skill::my-skill",
      componentKey: "my-skill",
    });
  });
});
