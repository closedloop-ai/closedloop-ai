import {
  ArtifactType,
  type BatchMoveArtifactsResult,
} from "@repo/api/src/types/artifact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { batchMoveUndoCalls } from "./batch-move-undo";

const FIRST = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "33333333-3333-4333-8333-333333333333";
const TARGET = "44444444-4444-4444-8444-444444444444";
const SIBLING = "55555555-5555-4555-8555-555555555555";

afterEach(() => vi.restoreAllMocks());

describe("Move to Project Undo", () => {
  it("restores each row to its own prior project with one guarded batch-move per prior project (ISS-13995 all-or-nothing)", () => {
    const calls = batchMoveUndoCalls(
      [
        receipt([
          [FIRST, ORIGIN],
          [CHILD, null],
          [SIBLING, ORIGIN],
        ]),
      ],
      TARGET
    );
    const everyRow = { [FIRST]: TARGET, [CHILD]: TARGET, [SIBLING]: TARGET };
    expect(calls).toEqual([
      expect.objectContaining({
        path: "/artifact-links/batch-move",
        body: {
          artifactId: FIRST,
          additionalArtifactIds: [SIBLING],
          targetProjectId: ORIGIN,
          includeDownstream: false,
          expectedProjectIdById: everyRow,
        },
      }),
      expect.objectContaining({
        path: "/artifact-links/batch-move",
        body: {
          artifactId: CHILD,
          additionalArtifactIds: [],
          targetProjectId: null,
          includeDownstream: false,
          expectedProjectIdById: {
            ...everyRow,
            [FIRST]: ORIGIN,
            [SIBLING]: ORIGIN,
          },
        },
      }),
    ]);
  });

  it("preserves the first origin for overlapping downstream moves and excludes no-ops", () => {
    const calls = batchMoveUndoCalls(
      [
        receipt([
          [FIRST, ORIGIN],
          [CHILD, TARGET],
        ]),
        receipt([
          [FIRST, TARGET],
          [CHILD, TARGET],
        ]),
      ],
      TARGET
    );
    expect(calls).toHaveLength(1);
    expect(calls?.[0]?.body).toMatchObject({
      artifactId: FIRST,
      targetProjectId: ORIGIN,
    });
  });

  it("omits Undo for an older API that supplies no prior membership", () => {
    const { priorProjectIds: _prior, ...legacy } = receipt([[FIRST, ORIGIN]]);
    expect(batchMoveUndoCalls([legacy], TARGET)).toBeUndefined();
  });

  // ISS-14491 E version skew: a server that leaves a row already in the
  // target out of both lists still gives this client a whole undo.
  it("E builds undo from a mixed-selection receipt that lists only the moved row", () => {
    const report = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation(() => undefined);
    const calls = batchMoveUndoCalls(
      [
        {
          ...receipt([[FIRST, ORIGIN]]),
          movedRootIds: [FIRST],
          notFoundArtifactIds: [],
        },
      ],
      TARGET
    );
    expect(calls).toEqual([
      expect.objectContaining({
        body: {
          artifactId: FIRST,
          additionalArtifactIds: [],
          targetProjectId: ORIGIN,
          includeDownstream: false,
          expectedProjectIdById: { [FIRST]: TARGET },
        },
      }),
    ]);
    expect(report).not.toHaveBeenCalled();
  });

  it.each(["malformed", "missing", "duplicate"])(
    "reports a %s snapshot through the existing error path",
    (invalid) => {
      const report = vi
        .spyOn(globalThis, "queueMicrotask")
        .mockImplementation(() => undefined);
      const result = receipt([[FIRST, ORIGIN]]);
      if (invalid === "malformed") {
        result.priorProjectIds = [{ artifactId: FIRST, projectId: "invalid" }];
      } else if (invalid === "missing") {
        result.priorProjectIds = [];
      } else {
        result.priorProjectIds?.push({ artifactId: FIRST, projectId: ORIGIN });
      }
      expect(batchMoveUndoCalls([result], TARGET)).toBeUndefined();
      expect(report).toHaveBeenCalledOnce();
    }
  );
});

function receipt(prior: [string, string | null][]): BatchMoveArtifactsResult {
  return {
    movedArtifacts: prior.map(([id]) => ({ id, type: ArtifactType.Document })),
    priorProjectIds: prior.map(([artifactId, projectId]) => ({
      artifactId,
      projectId,
    })),
  };
}
