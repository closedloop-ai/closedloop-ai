import { AgentSessionFieldMutationErrorCode } from "@repo/api/src/types/agent-session-field-mutation";
import {
  ArtifactType,
  type BatchMoveArtifactsInput,
  LinkType,
} from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import {
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { UNDO_COMMAND_REGISTRY } from "@repo/api/src/types/undo-command-registry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockWithDbAll } from "../utils/db-helpers";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: {
    DbNull: "DbNull",
    join: (items: unknown[]) => ({ joined: items }),
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      sql: strings.join("?"),
      values,
    }),
  },
}));

import { artifactLinksService } from "@/app/artifact-links/service";

const ORG_ID = "org-1";
const OTHER_ORG_ID = "org-2";
const TARGET_PROJECT_ID = "project-target";
const PARENT = "parent";
const CHILD = "child";
const GRANDCHILD = "grandchild";
const OTHER_ROOT = "other-root";
const OTHER_CHILD = "other-child";

type StoredArtifact = {
  id: string;
  organizationId: string;
  type: ArtifactType;
  subtype: DocumentType | null;
  projectId: string | null;
};
type SelectionWhere = { id: { in: string[] }; organizationId?: string };
type UpdateManyArgs = {
  where: { id: { in: string[] }; organizationId?: string };
  data: { projectId: string | null };
};
type LockStatement = {
  values: [string[] | { joined: { values: string[] }[] }, string, ...unknown[]];
};
type LinkWhere = {
  organizationId?: string;
  sourceId?: { in: string[] };
  linkType?: LinkType;
};

function doc(
  id: string,
  overrides: Partial<StoredArtifact> = {}
): StoredArtifact {
  return {
    id,
    organizationId: ORG_ID,
    type: ArtifactType.Document,
    subtype: DocumentType.Feature,
    projectId: "project-before",
    ...overrides,
  };
}

function sameUuidIn(ids: readonly string[], id: string): boolean {
  return ids.some((candidate) => candidate.toLowerCase() === id);
}

function setupSelectionTx(
  artifacts: StoredArtifact[],
  produces: Record<string, string[]>
) {
  const store = artifacts.map((artifact) => ({ ...artifact }));
  const links = Object.entries(produces).flatMap(([sourceId, targets]) =>
    targets.map((targetId) => ({
      id: `${sourceId}->${targetId}`,
      organizationId: ORG_ID,
      sourceId,
      targetId,
      linkType: LinkType.Produces,
      metadata: null,
      createdAt: new Date("2026-11-15T00:00:00.000Z"),
    }))
  );
  const inScope = (organizationId: string, scope?: string) =>
    scope === undefined || scope === organizationId;
  const lockedIds: string[][] = [];
  const lockStatements: LockStatement[] = [];
  const mockTx = {
    artifact: {
      findMany: vi.fn(({ where }: { where: SelectionWhere }) =>
        Promise.resolve(
          store
            .filter(
              (artifact) =>
                sameUuidIn(where.id.in, artifact.id) &&
                inScope(artifact.organizationId, where.organizationId)
            )
            .map(({ id, type, subtype }) => ({ id, type, subtype }))
        )
      ),
      updateMany: vi.fn(({ where, data }: UpdateManyArgs) => {
        const matched = store.filter(
          (artifact) =>
            sameUuidIn(where.id.in, artifact.id) &&
            inScope(artifact.organizationId, where.organizationId)
        );
        for (const artifact of matched) {
          artifact.projectId = data.projectId;
        }
        return Promise.resolve({ count: matched.length });
      }),
    },
    artifactLink: {
      findMany: vi.fn(({ where }: { where: LinkWhere }) =>
        Promise.resolve(
          links.filter(
            (link) =>
              inScope(link.organizationId, where.organizationId) &&
              (where.sourceId === undefined ||
                sameUuidIn(where.sourceId.in, link.sourceId)) &&
              (where.linkType === undefined || where.linkType === link.linkType)
          )
        )
      ),
    },
    $queryRaw: vi.fn((statement: LockStatement) => {
      const [idList, organizationId] = statement.values;
      const ids = Array.isArray(idList)
        ? idList
        : idList.joined.map((part) => part.values[0] ?? "");
      lockedIds.push(ids);
      lockStatements.push(statement);
      return Promise.resolve(
        store
          .filter(
            (artifact) =>
              sameUuidIn(ids, artifact.id) &&
              inScope(artifact.organizationId, organizationId) &&
              artifact.subtype !== DocumentType.Template
          )
          .map(({ id, type, projectId }) => ({ id, type, projectId }))
      );
    }),
    project: {
      findUnique: vi.fn(
        ({ where }: { where: { id: string; organizationId?: string } }) =>
          Promise.resolve(
            where.id.toLowerCase() === TARGET_PROJECT_ID &&
              inScope(ORG_ID, where.organizationId)
              ? { id: TARGET_PROJECT_ID }
              : null
          )
      ),
    },
  };
  mockWithDbAll(mockTx);
  return { mockTx, store, lockedIds, lockStatements };
}

function moveSelection(
  [artifactId, ...additionalArtifactIds]: string[],
  includeDownstream = true,
  expectedProjectId?: string | null
) {
  return artifactLinksService.batchMoveArtifacts(ORG_ID, {
    artifactId: artifactId ?? "",
    additionalArtifactIds,
    targetProjectId: TARGET_PROJECT_ID,
    includeDownstream,
    ...(expectedProjectId === undefined ? {} : { expectedProjectId }),
  });
}

function movedIds(result: Awaited<ReturnType<typeof moveSelection>>) {
  return result.ok
    ? result.value.movedArtifacts.map((artifact) => artifact.id).sort()
    : [];
}

const FAMILY = { [PARENT]: [CHILD], [CHILD]: [GRANDCHILD] };

describe("artifactLinksService.batchMoveArtifacts selection (ISS-14191)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("AC-1 moves a parent and its selected downstream child once, as one root", async () => {
    const { mockTx, store, lockedIds } = setupSelectionTx(
      [doc(PARENT), doc(CHILD), doc(GRANDCHILD)],
      FAMILY
    );

    const result = await moveSelection([PARENT, CHILD]);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT], notFoundArtifactIds: [] },
    });
    expect(movedIds(result)).toEqual([CHILD, GRANDCHILD, PARENT].sort());
    expect(lockedIds).toHaveLength(1);
    expect([...(lockedIds[0] ?? [])].sort()).toEqual(
      [CHILD, GRANDCHILD, PARENT].sort()
    );
    expect(mockTx.artifact.updateMany).toHaveBeenCalledTimes(1);
    expect(result.ok && result.value.projectChanges).toHaveLength(3);
    expect(store.every((a) => a.projectId === TARGET_PROJECT_ID)).toBe(true);
  });

  it("AC-1 counts the parent as the root when the child is listed first", async () => {
    const { lockedIds } = setupSelectionTx(
      [doc(PARENT), doc(CHILD), doc(GRANDCHILD)],
      FAMILY
    );

    const result = await moveSelection([CHILD, PARENT]);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT], notFoundArtifactIds: [] },
    });
    expect(movedIds(result)).toEqual([CHILD, GRANDCHILD, PARENT].sort());
    expect([...(lockedIds[0] ?? [])].sort()).toEqual(
      [CHILD, GRANDCHILD, PARENT].sort()
    );
  });

  it("AC-1 moves a child two selected roots share once, and keeps both roots", async () => {
    const { lockedIds } = setupSelectionTx(
      [doc(PARENT), doc(OTHER_ROOT), doc(CHILD)],
      { [PARENT]: [CHILD], [OTHER_ROOT]: [CHILD] }
    );

    const result = await moveSelection([PARENT, OTHER_ROOT, PARENT]);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT, OTHER_ROOT], notFoundArtifactIds: [] },
    });
    expect([...(lockedIds[0] ?? [])].sort()).toEqual(
      [CHILD, OTHER_ROOT, PARENT].sort()
    );
  });

  it("AC-2 moves two unrelated selected subtrees, each as its own root", async () => {
    const { store } = setupSelectionTx(
      [doc(PARENT), doc(CHILD), doc(OTHER_ROOT), doc(OTHER_CHILD)],
      { [PARENT]: [CHILD], [OTHER_ROOT]: [OTHER_CHILD] }
    );

    const result = await moveSelection([PARENT, OTHER_ROOT]);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT, OTHER_ROOT], notFoundArtifactIds: [] },
    });
    expect(movedIds(result)).toEqual(
      [CHILD, OTHER_CHILD, OTHER_ROOT, PARENT].sort()
    );
    expect(
      result.ok &&
        [...result.value.projectChanges].sort((a, b) =>
          a.artifactId.localeCompare(b.artifactId)
        )
    ).toEqual(
      [CHILD, OTHER_CHILD, OTHER_ROOT, PARENT].sort().map((artifactId) => ({
        artifactId,
        before: "project-before",
        after: TARGET_PROJECT_ID,
      }))
    );
    expect(store.every((a) => a.projectId === TARGET_PROJECT_ID)).toBe(true);
  });

  it("AC-2 reads the downstream of a large selection in one statement per depth level", async () => {
    const roots = Array.from({ length: 1000 }, (_, index) => `root-${index}`);
    const { mockTx, lockedIds, lockStatements } = setupSelectionTx(
      roots.flatMap((root) => [doc(root), doc(`${root}-child`)]),
      Object.fromEntries(roots.map((root) => [root, [`${root}-child`]]))
    );

    const result = await moveSelection(roots);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: roots, notFoundArtifactIds: [] },
    });
    expect(mockTx.artifactLink.findMany).toHaveBeenCalledTimes(2);
    expect(mockTx.artifact.findMany).toHaveBeenCalledTimes(1);
    expect(mockTx.project.findUnique).toHaveBeenCalledTimes(1);
    expect(lockedIds).toHaveLength(1);
    expect(lockedIds[0]).toHaveLength(2000);
    expect(Array.isArray(lockStatements[0]?.values[0])).toBe(true);
    expect(lockStatements[0]?.values).toHaveLength(4);
    expect(mockTx.artifact.updateMany).toHaveBeenCalledTimes(1);
  });

  it("AC-2 without downstream moves every selected id as its own root, and nothing else", async () => {
    const { mockTx, store } = setupSelectionTx(
      [doc(PARENT), doc(CHILD), doc(GRANDCHILD)],
      FAMILY
    );

    const result = await moveSelection([PARENT, CHILD], false);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT, CHILD], notFoundArtifactIds: [] },
    });
    expect(movedIds(result)).toEqual([CHILD, PARENT].sort());
    expect(mockTx.artifactLink.findMany).not.toHaveBeenCalled();
    expect(store.find((a) => a.id === GRANDCHILD)?.projectId).toBe(
      "project-before"
    );
  });

  it("keeps the earliest selected member as the root of a legacy PRODUCES cycle", async () => {
    setupSelectionTx([doc(PARENT), doc(CHILD)], {
      [PARENT]: [CHILD],
      [CHILD]: [PARENT],
    });

    const result = await moveSelection([CHILD, PARENT]);

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [CHILD], notFoundArtifactIds: [] },
    });
    expect(movedIds(result)).toEqual([CHILD, PARENT].sort());
  });

  it("reports another org's id and a dormant template as not found, and moves the rest", async () => {
    const foreign = doc("foreign", { organizationId: OTHER_ORG_ID });
    const template = doc("template", { subtype: DocumentType.Template });
    const { store, mockTx } = setupSelectionTx(
      [doc(PARENT), doc(CHILD), foreign, template],
      { [PARENT]: [CHILD] }
    );

    const result = await moveSelection([foreign.id, PARENT, template.id]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        movedRootIds: [PARENT],
        notFoundArtifactIds: [foreign.id, template.id],
      },
    });
    expect(movedIds(result)).toEqual([CHILD, PARENT].sort());
    expect(store.find((a) => a.id === foreign.id)?.projectId).toBe(
      "project-before"
    );
    expect(store.find((a) => a.id === template.id)?.projectId).toBe(
      "project-before"
    );
    expect(mockTx.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_ID }),
      })
    );
  });

  it("refuses with NotFound and moves nothing when no selected id is the caller's", async () => {
    const foreign = doc("foreign", { organizationId: OTHER_ORG_ID });
    const { store, mockTx } = setupSelectionTx([foreign], {});

    const result = await moveSelection([foreign.id, "missing"]);

    expect(result).toEqual({ ok: false, error: 404 });
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
    expect(store[0]?.projectId).toBe("project-before");
  });

  it("refuses with BadRequest and moves nothing when the destination is not the caller's", async () => {
    const { store, mockTx } = setupSelectionTx([doc(PARENT), doc(CHILD)], {});

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: PARENT,
      additionalArtifactIds: [CHILD],
      targetProjectId: "project-other-org",
      includeDownstream: true,
    });

    expect(result).toEqual({ ok: false, error: 400 });
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
    expect(store.every((a) => a.projectId === "project-before")).toBe(true);
  });

  it("refuses a selection whose named artifact is not in the expected project, and moves nothing", async () => {
    const { store, mockTx } = setupSelectionTx(
      [doc(PARENT), doc(OTHER_ROOT)],
      {}
    );

    const result = await moveSelection(
      [PARENT, OTHER_ROOT],
      true,
      "project-the-caller-saw"
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: AgentSessionFieldMutationErrorCode.StaleProjectId },
    });
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
    expect(store.every((a) => a.projectId === "project-before")).toBe(true);
  });

  it("guards only the named artifact: another selected id in a different project still moves", async () => {
    const { store } = setupSelectionTx(
      [doc(PARENT), doc(OTHER_ROOT, { projectId: "project-elsewhere" })],
      {}
    );

    const result = await moveSelection(
      [PARENT, OTHER_ROOT],
      true,
      "project-before"
    );

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT, OTHER_ROOT] },
    });
    expect(store.every((a) => a.projectId === TARGET_PROJECT_ID)).toBe(true);
  });
  describe("a PRODUCES chain deeper than one walk (n0 to n51)", () => {
    const chain = Array.from({ length: 52 }, (_, index) => `n${index}`);
    const produces = Object.fromEntries(
      chain.slice(0, -1).map((id, index) => [id, [chain[index + 1] ?? ""]])
    );

    for (const order of [
      ["n0", "n1"],
      ["n1", "n0"],
    ]) {
      it(`AC-1 moves the whole chain once, with n0 as the one root, for [${order.join(", ")}]`, async () => {
        const { store } = setupSelectionTx(
          chain.map((id) => doc(id)),
          produces
        );

        const result = await moveSelection(order);

        expect(result).toMatchObject({
          ok: true,
          value: { movedRootIds: ["n0"], notFoundArtifactIds: [] },
        });
        expect(movedIds(result)).toEqual([...chain].sort());
        expect(store.every((a) => a.projectId === TARGET_PROJECT_ID)).toBe(
          true
        );
      });
    }

    for (const order of [
      ["n0", "n1", "n51"],
      ["n51", "n1", "n0"],
    ]) {
      it(`counts n0 as the only root when n1 reaches n51 but n0 does not, for [${order.join(", ")}]`, async () => {
        setupSelectionTx(
          chain.map((id) => doc(id)),
          produces
        );

        const result = await moveSelection(order);

        expect(result).toMatchObject({
          ok: true,
          value: { movedRootIds: ["n0"], notFoundArtifactIds: [] },
        });
        expect(movedIds(result)).toEqual([...chain].sort());
      });
    }
  });

  it("moves a selection named in upper case, and reports and records it in lower case", async () => {
    const { store } = setupSelectionTx(
      [doc(PARENT), doc(CHILD), doc(OTHER_ROOT)],
      { [PARENT]: [CHILD] }
    );

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: PARENT.toUpperCase(),
      additionalArtifactIds: [CHILD.toUpperCase(), OTHER_ROOT.toUpperCase()],
      targetProjectId: TARGET_PROJECT_ID.toUpperCase(),
      includeDownstream: true,
      expectedProjectId: "PROJECT-BEFORE",
    });

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT, OTHER_ROOT], notFoundArtifactIds: [] },
    });
    expect(
      result.ok && result.value.projectChanges.map((change) => change.after)
    ).toEqual([TARGET_PROJECT_ID, TARGET_PROJECT_ID, TARGET_PROJECT_ID]);
    expect(store.every((a) => a.projectId === TARGET_PROJECT_ID)).toBe(true);
  });
  describe("a legacy PRODUCES ring of 90 with three selected ids 30 apart", () => {
    const ring = Array.from({ length: 90 }, (_, index) => `r${index}`);
    const produces = Object.fromEntries(
      ring.map((id, index) => [id, [ring[(index + 1) % ring.length] ?? ""]])
    );

    for (const order of [
      ["r0", "r30", "r60"],
      ["r60", "r0", "r30"],
      ["r30", "r60", "r0"],
    ]) {
      it(`moves the whole ring with the first selected id as its one root, for [${order.join(", ")}]`, async () => {
        const { store } = setupSelectionTx(
          ring.map((id) => doc(id)),
          produces
        );

        const result = await moveSelection(order);

        expect(result).toMatchObject({
          ok: true,
          value: { movedRootIds: [order[0]], notFoundArtifactIds: [] },
        });
        expect(movedIds(result)).toEqual([...ring].sort());
        expect(store.every((a) => a.projectId === TARGET_PROJECT_ID)).toBe(
          true
        );
      });
    }
  });

  it("refuses an upper-case named artifact whose project is not the expected one, and moves nothing", async () => {
    const { store, mockTx } = setupSelectionTx(
      [doc(PARENT, { projectId: "project-elsewhere" }), doc(OTHER_ROOT)],
      {}
    );

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: PARENT.toUpperCase(),
      additionalArtifactIds: [OTHER_ROOT],
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: true,
      expectedProjectId: "project-before",
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: AgentSessionFieldMutationErrorCode.StaleProjectId },
    });
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
    expect(store.map((a) => a.projectId)).toEqual([
      "project-elsewhere",
      "project-before",
    ]);
  });

  it("moves one artifact once when its id is named in two letter cases", async () => {
    setupSelectionTx([doc(PARENT)], {});

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: PARENT.toUpperCase(),
      additionalArtifactIds: [PARENT],
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: true,
    });

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT], notFoundArtifactIds: [] },
    });
    expect(result.ok && result.value.projectChanges).toHaveLength(1);
  });
  it("moves one artifact once when its id is named in two letter cases, without downstream", async () => {
    setupSelectionTx([doc(PARENT)], {});

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: PARENT.toUpperCase(),
      additionalArtifactIds: [PARENT],
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
    });

    expect(result).toMatchObject({
      ok: true,
      value: { movedRootIds: [PARENT], notFoundArtifactIds: [] },
    });
    expect(result.ok && result.value.projectChanges).toHaveLength(1);
  });
});

describe("artifactLinksService.batchMoveArtifacts per-row guards (ISS-13995)", () => {
  const GUARD_ONLY = "guard-only";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function guardedMove(
    [artifactId, ...additionalArtifactIds]: string[],
    expectedProjectIdById: Record<string, string | null>
  ) {
    return artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: artifactId ?? "",
      additionalArtifactIds,
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
      expectedProjectIdById,
    });
  }

  it("moves nothing when one guarded row of the selection is stale", async () => {
    const { store, mockTx } = setupSelectionTx(
      [
        doc(PARENT),
        doc(OTHER_ROOT, { projectId: "project-someone-chose" }),
        doc(OTHER_CHILD),
      ],
      {}
    );

    const result = await guardedMove([PARENT, OTHER_ROOT, OTHER_CHILD], {
      [PARENT]: "project-before",
      [OTHER_ROOT]: "project-before",
      [OTHER_CHILD]: "project-before",
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: AgentSessionFieldMutationErrorCode.StaleProjectId,
        details: {
          staleProjectIds: [
            {
              documentId: OTHER_ROOT,
              currentProjectId: "project-someone-chose",
              expectedProjectId: "project-before",
            },
          ],
        },
      },
    });
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
    expect(store.map((a) => a.projectId)).toEqual([
      "project-before",
      "project-someone-chose",
      "project-before",
    ]);
  });

  it("refuses on a stale row it only guards, so a later request of the same Undo never runs split", async () => {
    const { store, mockTx } = setupSelectionTx(
      [doc(PARENT), doc(GUARD_ONLY, { projectId: "project-someone-chose" })],
      {}
    );

    const result = await guardedMove([PARENT], {
      [PARENT]: "project-before",
      [GUARD_ONLY]: "project-before",
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: AgentSessionFieldMutationErrorCode.StaleProjectId },
    });
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
    expect(store.find((a) => a.id === PARENT)?.projectId).toBe(
      "project-before"
    );
  });

  it("moves only the requested rows when every guard holds, locking the guarded row in the same statement", async () => {
    const { store, lockedIds } = setupSelectionTx(
      [doc(PARENT), doc(GUARD_ONLY)],
      {}
    );

    const result = await guardedMove([PARENT], {
      [PARENT]: "project-before",
      [GUARD_ONLY]: "project-before",
    });

    expect(movedIds(result)).toEqual([PARENT]);
    expect(result.ok && result.value.projectChanges).toEqual([
      {
        artifactId: PARENT,
        before: "project-before",
        after: TARGET_PROJECT_ID,
      },
    ]);
    expect(lockedIds).toEqual([[PARENT, GUARD_ONLY]]);
    expect(store.find((a) => a.id === GUARD_ONLY)?.projectId).toBe(
      "project-before"
    );
  });

  it("restores a selection from two prior projects when the registry's Undo requests run in order", async () => {
    const { store } = setupSelectionTx(
      [doc(PARENT), doc(OTHER_ROOT), doc(OTHER_CHILD)],
      {}
    );
    const calls = UNDO_COMMAND_REGISTRY[
      UndoMutationKind.ArtifactProjectChange
    ].inverse({
      entity: {
        type: UndoEntityType.Artifact,
        ids: [PARENT, OTHER_ROOT, OTHER_CHILD],
      },
      priorValue: {
        [PARENT]: TARGET_PROJECT_ID,
        [OTHER_ROOT]: null,
        [OTHER_CHILD]: TARGET_PROJECT_ID,
      },
      newValue: {
        [PARENT]: "project-before",
        [OTHER_ROOT]: "project-before",
        [OTHER_CHILD]: "project-before",
      },
    });

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const result = await artifactLinksService.batchMoveArtifacts(
        ORG_ID,
        call.body as BatchMoveArtifactsInput
      );
      expect(result).toMatchObject({ ok: true });
    }
    expect(store.map((a) => a.projectId)).toEqual([
      TARGET_PROJECT_ID,
      null,
      TARGET_PROJECT_ID,
    ]);
  });
});
