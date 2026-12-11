import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  IssueStatus,
  type UpdateDocumentInput,
} from "@repo/api/src/types/document";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import {
  type BatchUpdatePriorityInput,
  type BatchUpdateStatusInput,
  withBatchExpectedPriorityGuard,
  withBatchExpectedStatusGuard,
  withExpectedValueGuards,
} from "@repo/app/documents/hooks/expected-value-guards";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";

const DOC_ID = "doc-1";
const OTHER_ID = "doc-2";

const CAPABILITY = {
  allowedStatuses: [],
  expectedStatusField: "expectedStatus",
  expectedStatusByIdField: "expectedStatusById",
};

type RowFields = {
  status?: unknown;
  priority?: unknown;
  assigneeId?: unknown;
};

let queryClient: QueryClient;

beforeEach(() => {
  queryClient = new QueryClient();
});

function row(id: string, fields: RowFields = {}) {
  return { id, statusMutation: CAPABILITY, ...fields };
}

function seedDetail(id: string, fields: RowFields) {
  queryClient.setQueryData(documentKeys.detail(id), row(id, fields));
}

function seedOther(key: string, data: unknown, updatedAt: number) {
  queryClient.setQueryData(["other", key], data, { updatedAt });
}

function nest(value: unknown, levels: number): unknown {
  let wrapped = value;
  for (let i = 0; i < levels; i++) {
    wrapped = { child: wrapped };
  }
  return wrapped;
}

function body(
  extra: Omit<UpdateDocumentInput, "id">
): Omit<UpdateDocumentInput, "id"> {
  return extra;
}

describe("withExpectedValueGuards: status", () => {
  it("adds expectedStatus from the detail cache entry", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    const input = body({ status: DocumentStatus.Approved });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toEqual({
      status: DocumentStatus.Approved,
      expectedStatus: DocumentStatus.Draft,
    });
  });

  it("accepts an issue status as the cached value", () => {
    seedDetail(DOC_ID, { status: IssueStatus.InProgress });

    expect(
      withExpectedValueGuards(
        queryClient,
        DOC_ID,
        body({ status: IssueStatus.Done })
      ).expectedStatus
    ).toBe(IssueStatus.InProgress);
  });

  it("returns the same body when no status is being written", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    const input = body({ title: "x" });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("keeps a caller-supplied expectedStatus", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    const input = body({
      status: DocumentStatus.Approved,
      expectedStatus: DocumentStatus.InReview,
    });

    expect(
      withExpectedValueGuards(queryClient, DOC_ID, input).expectedStatus
    ).toBe(DocumentStatus.InReview);
  });

  it("leaves the write unguarded on a cold cache", () => {
    const input = body({ status: DocumentStatus.Approved });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("leaves the write unguarded when the cached status is not a known status", () => {
    seedDetail(DOC_ID, { status: "FROM_A_NEWER_PEER" });
    const input = body({ status: DocumentStatus.Approved });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("leaves the write unguarded when the cached status is not a string", () => {
    seedDetail(DOC_ID, { status: 3 });
    const input = body({ status: DocumentStatus.Approved });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("ignores a cached row that lacks the status mutation capability", () => {
    queryClient.setQueryData(documentKeys.detail(DOC_ID), {
      id: DOC_ID,
      status: DocumentStatus.Draft,
    });
    const input = body({ status: DocumentStatus.Approved });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it.each([
    ["a non-record capability", "yes"],
    [
      "allowedStatuses that is not an array",
      { ...CAPABILITY, allowedStatuses: "all" },
    ],
    [
      "a wrong expectedStatusField",
      { ...CAPABILITY, expectedStatusField: "other" },
    ],
    [
      "a wrong expectedStatusByIdField",
      { ...CAPABILITY, expectedStatusByIdField: "other" },
    ],
  ])("ignores a row with %s", (_name, statusMutation) => {
    queryClient.setQueryData(documentKeys.detail(DOC_ID), {
      id: DOC_ID,
      status: DocumentStatus.Draft,
      statusMutation,
    });
    const input = body({ status: DocumentStatus.Approved });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });
});

describe("withExpectedValueGuards: priority", () => {
  it("adds expectedPriority from the cache", () => {
    seedDetail(DOC_ID, { priority: Priority.High });

    expect(
      withExpectedValueGuards(
        queryClient,
        DOC_ID,
        body({ priority: Priority.Low })
      )
    ).toEqual({ priority: Priority.Low, expectedPriority: Priority.High });
  });

  it("asserts expectedPriority null when the cached row holds no priority", () => {
    seedDetail(DOC_ID, { priority: null });
    const result = withExpectedValueGuards(
      queryClient,
      DOC_ID,
      body({ priority: Priority.Low })
    );

    expect(result).toHaveProperty("expectedPriority", null);
  });

  it("leaves the write unguarded for a priority only a newer peer knows", () => {
    seedDetail(DOC_ID, { priority: "CRITICAL" });
    const input = body({ priority: Priority.Low });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("leaves the write unguarded when the cached row has no priority key", () => {
    seedDetail(DOC_ID, {});
    const input = body({ priority: Priority.Low });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("returns the same body when no priority is being written", () => {
    seedDetail(DOC_ID, { priority: Priority.High });
    const input = body({ title: "x" });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("keeps a caller-supplied expectedPriority, including null", () => {
    seedDetail(DOC_ID, { priority: Priority.High });
    const input = body({ priority: Priority.Low, expectedPriority: null });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toHaveProperty(
      "expectedPriority",
      null
    );
  });
});

describe("withExpectedValueGuards: assignee", () => {
  it("adds expectedAssigneeId from the cache", () => {
    seedDetail(DOC_ID, { assigneeId: "user-1" });

    expect(
      withExpectedValueGuards(
        queryClient,
        DOC_ID,
        body({ assigneeId: "user-2" })
      )
    ).toEqual({ assigneeId: "user-2", expectedAssigneeId: "user-1" });
  });

  it("asserts expectedAssigneeId null when the cached row is unassigned", () => {
    seedDetail(DOC_ID, { assigneeId: null });
    const result = withExpectedValueGuards(
      queryClient,
      DOC_ID,
      body({ assigneeId: "user-2" })
    );

    expect(result).toHaveProperty("expectedAssigneeId", null);
  });

  it("leaves the write unguarded when the cached assigneeId is neither string nor null", () => {
    seedDetail(DOC_ID, { assigneeId: 7 });
    const input = body({ assigneeId: "user-2" });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("leaves the write unguarded when the cached row has no assigneeId key", () => {
    seedDetail(DOC_ID, {});
    const input = body({ assigneeId: "user-2" });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("returns the same body when no assignee is being written", () => {
    seedDetail(DOC_ID, { assigneeId: "user-1" });
    const input = body({ title: "x" });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toBe(input);
  });

  it("keeps a caller-supplied expectedAssigneeId, including null", () => {
    seedDetail(DOC_ID, { assigneeId: "user-1" });
    const input = body({ assigneeId: "user-2", expectedAssigneeId: null });

    expect(withExpectedValueGuards(queryClient, DOC_ID, input)).toHaveProperty(
      "expectedAssigneeId",
      null
    );
  });
});

describe("withExpectedValueGuards: combined", () => {
  it("guards status, priority and assignee in one body", () => {
    seedDetail(DOC_ID, {
      status: DocumentStatus.Draft,
      priority: Priority.Medium,
      assigneeId: null,
    });

    expect(
      withExpectedValueGuards(
        queryClient,
        DOC_ID,
        body({
          status: DocumentStatus.Approved,
          priority: Priority.Urgent,
          assigneeId: "user-2",
        })
      )
    ).toEqual({
      status: DocumentStatus.Approved,
      priority: Priority.Urgent,
      assigneeId: "user-2",
      expectedStatus: DocumentStatus.Draft,
      expectedPriority: Priority.Medium,
      expectedAssigneeId: null,
    });
  });
});

describe("withBatchExpectedStatusGuard", () => {
  it("returns the input untouched when expectedStatusById is supplied", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    const input: BatchUpdateStatusInput = {
      documentIds: [DOC_ID],
      status: DocumentStatus.Approved,
      expectedStatusById: {},
    };

    expect(withBatchExpectedStatusGuard(queryClient, input)).toBe(input);
  });

  it("builds expectedStatusById from the cache for every id it can answer", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    seedDetail(OTHER_ID, { status: DocumentStatus.InReview });
    const input: BatchUpdateStatusInput = {
      documentIds: [DOC_ID, OTHER_ID],
      status: DocumentStatus.Approved,
    };

    expect(withBatchExpectedStatusGuard(queryClient, input)).toEqual({
      ...input,
      expectedStatusById: {
        [DOC_ID]: DocumentStatus.Draft,
        [OTHER_ID]: DocumentStatus.InReview,
      },
    });
  });

  it("omits ids the cache cannot answer", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    const result = withBatchExpectedStatusGuard(queryClient, {
      documentIds: [DOC_ID, OTHER_ID],
      status: DocumentStatus.Approved,
    });

    expect(result.expectedStatusById).toEqual({
      [DOC_ID]: DocumentStatus.Draft,
    });
  });

  it("returns the input itself on a cold cache", () => {
    const input: BatchUpdateStatusInput = {
      documentIds: [DOC_ID],
      status: DocumentStatus.Approved,
    };

    expect(withBatchExpectedStatusGuard(queryClient, input)).toBe(input);
  });
});

describe("withBatchExpectedPriorityGuard", () => {
  it("returns the input untouched when expectedPriorityById is supplied", () => {
    seedDetail(DOC_ID, { priority: Priority.High });
    const input: BatchUpdatePriorityInput = {
      documentIds: [DOC_ID],
      priority: Priority.Low,
      expectedPriorityById: {},
    };

    expect(withBatchExpectedPriorityGuard(queryClient, input)).toBe(input);
  });

  it("builds expectedPriorityById including a null assertion", () => {
    seedDetail(DOC_ID, { priority: Priority.High });
    seedDetail(OTHER_ID, { priority: null });
    const result = withBatchExpectedPriorityGuard(queryClient, {
      documentIds: [DOC_ID, OTHER_ID],
      priority: Priority.Low,
    });

    expect(result.expectedPriorityById).toEqual({
      [DOC_ID]: Priority.High,
      [OTHER_ID]: null,
    });
  });

  it("returns the input itself on a cold cache", () => {
    const input: BatchUpdatePriorityInput = {
      documentIds: [DOC_ID],
      priority: Priority.Low,
    };

    expect(withBatchExpectedPriorityGuard(queryClient, input)).toBe(input);
  });
});

describe("cache scan", () => {
  const statusInput: BatchUpdateStatusInput = {
    documentIds: [DOC_ID],
    status: DocumentStatus.Approved,
  };

  it("prefers the detail entry over a newer list entry", () => {
    seedDetail(DOC_ID, { status: DocumentStatus.Draft });
    seedOther(
      "list",
      [row(DOC_ID, { status: DocumentStatus.Executed })],
      9_999_999_999_999
    );

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.Draft });
  });

  it("reads other cached queries newest first", () => {
    seedOther("old", [row(DOC_ID, { status: DocumentStatus.Draft })], 1000);
    seedOther("new", [row(DOC_ID, { status: DocumentStatus.InReview })], 2000);

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.InReview });
  });

  it("falls through to an older query when the newest row cannot answer", () => {
    seedOther("old", [row(DOC_ID, { status: DocumentStatus.Draft })], 1000);
    seedOther("new", [row(DOC_ID, { status: "FROM_A_NEWER_PEER" })], 2000);

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.Draft });
  });

  it("finds rows nested in arrays and objects", () => {
    seedOther(
      "nested",
      { pages: [{ items: [row(DOC_ID, { status: DocumentStatus.Draft })] }] },
      1000
    );

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.Draft });
  });

  it("finds a row nested inside another row", () => {
    seedOther(
      "parent",
      {
        id: "parent",
        children: [row(DOC_ID, { status: DocumentStatus.Draft })],
      },
      1000
    );

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.Draft });
  });

  it("reads a row at the maximum scan depth", () => {
    seedOther(
      "deep",
      nest(row(DOC_ID, { status: DocumentStatus.Draft }), 8),
      1000
    );

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.Draft });
  });

  it("ignores a row one level past the maximum scan depth", () => {
    seedOther(
      "too-deep",
      nest(row(DOC_ID, { status: DocumentStatus.Draft }), 9),
      1000
    );

    expect(withBatchExpectedStatusGuard(queryClient, statusInput)).toBe(
      statusInput
    );
  });

  it("ignores rows whose id is not a string or not requested", () => {
    seedOther(
      "noise",
      [
        { id: 5, statusMutation: CAPABILITY, status: DocumentStatus.Draft },
        row("unrequested", { status: DocumentStatus.Draft }),
        "text",
        null,
      ],
      1000
    );

    expect(withBatchExpectedStatusGuard(queryClient, statusInput)).toBe(
      statusInput
    );
  });

  it("keeps the first answer for an id and does not overwrite it from a later row", () => {
    seedOther(
      "dupes",
      [
        row(DOC_ID, { status: DocumentStatus.Draft }),
        row(DOC_ID, { status: DocumentStatus.Executed }),
      ],
      1000
    );

    expect(
      withBatchExpectedStatusGuard(queryClient, statusInput).expectedStatusById
    ).toEqual({ [DOC_ID]: DocumentStatus.Draft });
  });

  it("answers ids from separate queries in one batch", () => {
    seedOther("a", [row(DOC_ID, { status: DocumentStatus.Draft })], 1000);
    seedOther("b", [row(OTHER_ID, { status: DocumentStatus.Approved })], 2000);

    expect(
      withBatchExpectedStatusGuard(queryClient, {
        documentIds: [DOC_ID, OTHER_ID],
        status: DocumentStatus.Obsolete,
      }).expectedStatusById
    ).toEqual({
      [DOC_ID]: DocumentStatus.Draft,
      [OTHER_ID]: DocumentStatus.Approved,
    });
  });
});
