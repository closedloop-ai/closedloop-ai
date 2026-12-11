import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  type UndoCommandContext,
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError } from "../api/api-error";
import { createApiClient } from "../api/create-api-client";
import { dispatchUndoCalls } from "../lib/undo-dispatch";
import {
  BULK_FIELD_UNDO_KIND,
  bulkFieldUndoContext,
  bulkUndoCalls,
} from "./bulk-undo";

const OVER_LIMIT_IDS = Array.from(
  { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
  (_, index) => `issue-${index}`
);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bulkUndoCalls", () => {
  it.each<{
    refusal: string;
    kind: UndoMutationKind;
    context: UndoCommandContext;
  }>([
    {
      refusal: "a selection past the batch limit",
      kind: UndoMutationKind.ArtifactBulkStatusChange,
      context: {
        entity: { type: UndoEntityType.Artifact, ids: OVER_LIMIT_IDS },
        priorValue: Object.fromEntries(
          OVER_LIMIT_IDS.map((id) => [id, IssueStatus.Todo])
        ),
        newValue: Object.fromEntries(
          OVER_LIMIT_IDS.map((id) => [id, IssueStatus.Done])
        ),
      },
    },
    {
      refusal: "a prior value that was never captured",
      kind: UndoMutationKind.ArtifactPriorityChange,
      context: {
        entity: { type: UndoEntityType.Artifact, ids: ["issue-a"] },
        priorValue: {},
        newValue: { "issue-a": null },
      },
    },
  ])("offers no Undo and reports nothing for $refusal", ({ kind, context }) => {
    const report = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation(() => undefined);

    expect(bulkUndoCalls(kind, context)).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  it("offers no Undo and rethrows any other registry throw outside the call", () => {
    let rethrow: (() => void) | undefined;
    vi.spyOn(globalThis, "queueMicrotask").mockImplementation((callback) => {
      rethrow = callback;
    });

    expect(
      bulkUndoCalls(UndoMutationKind.ArtifactBulkStatusChange, {
        entity: { type: UndoEntityType.Artifact, ids: ["issue-a"] },
        priorValue: { "issue-a": null },
        newValue: { "issue-a": IssueStatus.Done },
      })
    ).toBeUndefined();

    expect(rethrow).toThrow("expected a string value for entity issue-a");
  });
});

const ROW = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const TEAMMATE = "33333333-3333-4333-8333-333333333333";

const WRITE_SCHEMAS = {
  status: z
    .object({
      status: z.string(),
      expectedStatusById: z.record(z.string(), z.string()).optional(),
    })
    .transform((body) => ({
      value: body.status,
      expected: body.expectedStatusById?.[ROW],
    })),
  priority: z
    .object({
      priority: z.string().nullable(),
      expectedPriority: z.string().nullable().optional(),
    })
    .transform((body) => ({
      value: body.priority,
      expected: body.expectedPriority,
    })),
  owner: z
    .object({
      assigneeId: z.string().nullable(),
      expectedAssigneeId: z.string().nullable().optional(),
    })
    .transform((body) => ({
      value: body.assigneeId,
      expected: body.expectedAssigneeId,
    })),
};

const FIELD_CASES = [
  {
    field: "status",
    prior: IssueStatus.Todo,
    forward: IssueStatus.Done,
    teammate: IssueStatus.InProgress,
    guard: { expectedStatusById: { [ROW]: IssueStatus.Done } },
  },
  {
    field: "priority",
    prior: Priority.Low,
    forward: Priority.High,
    teammate: Priority.Urgent,
    guard: { expectedPriority: Priority.High },
  },
  {
    field: "owner",
    prior: null,
    forward: OWNER,
    teammate: TEAMMATE,
    guard: { expectedAssigneeId: OWNER },
  },
] as const;

describe("a bulk field Undo is guarded on the value its forward wrote", () => {
  it.each(FIELD_CASES)(
    "$field: a row a teammate changed is refused, not overwritten",
    async ({ field, prior, forward, teammate, guard }) => {
      const row = guardedRow(field, teammate);

      await expect(
        dispatchUndoCalls(row.client, undoCallsFor(field, prior, forward))
      ).rejects.toBeInstanceOf(ApiError);

      expect(row.bodies).toEqual([expect.objectContaining(guard)]);
      expect(row.current()).toBe(teammate);
    }
  );

  it.each(FIELD_CASES)(
    "$field: a row still at the forward value is restored",
    async ({ field, prior, forward, guard }) => {
      const row = guardedRow(field, forward);

      await dispatchUndoCalls(row.client, undoCallsFor(field, prior, forward));

      expect(row.bodies).toEqual([expect.objectContaining(guard)]);
      expect(row.current()).toBe(prior);
    }
  );
});

function undoCallsFor(
  field: keyof typeof BULK_FIELD_UNDO_KIND,
  prior: string | null,
  forward: string
) {
  const context = bulkFieldUndoContext({
    appliedIds: [ROW],
    priorById: new Map([[ROW, prior]]),
    value: forward,
    transactionIds: [],
  });
  const calls = context && bulkUndoCalls(BULK_FIELD_UNDO_KIND[field], context);
  if (!calls) {
    throw new Error("Expected an Undo");
  }
  return calls;
}

function guardedRow(field: keyof typeof WRITE_SCHEMAS, initial: string | null) {
  let stored = initial;
  const bodies: unknown[] = [];
  const respond = (status: number, envelope: unknown) =>
    Promise.resolve(Response.json(envelope, { status }));
  const client = createApiClient({
    deploymentId: null,
    getToken: () => Promise.resolve("token"),
    honorsAbortSignal: true,
    orgId: "org-1",
    resolveApiOrigin: () => "https://api.example.test",
    userId: "user-1",
    waitForAuthLoaded: () => Promise.resolve(),
    doFetch: (input, init) => {
      const body: unknown = JSON.parse(String(init?.body));
      bodies.push(body);
      const { value, expected } = WRITE_SCHEMAS[field].parse(body);
      const stale =
        expected !== undefined && stored !== expected && stored !== value;
      if (!stale) {
        stored = value;
      }
      if (String(input).endsWith("/v2")) {
        const result = stale
          ? batchItemFailed(ROW, BatchItemFailureCode.StaleStatus)
          : batchItemApplied(ROW);
        return respond(200, { success: true, data: { results: [result] } });
      }
      return stale
        ? respond(409, { success: false, error: "TEST ONLY: stale" })
        : respond(200, { success: true, data: {} });
    },
  });
  return { client, bodies, current: () => stored };
}
