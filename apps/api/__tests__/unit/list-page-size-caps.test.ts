import {
  SESSION_LIST_MAX_LIMIT,
  SESSION_LIST_MAX_OFFSET,
} from "@repo/api/src/types/agent-session-list-limits";
import {
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { branchServerPageQuerySchema } from "@repo/api/src/types/branch-list-contract-schema";
import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";
import { clamp } from "@repo/api/src/utils/math";
import { describe, expect, it } from "vitest";
import { agentSessionListQuerySchema } from "@/app/agent-sessions/validators";
import {
  BRANCH_LIST_MAX_LIMIT,
  branchListQuerySchema,
} from "@/app/branches/branch-list-query";
import {
  resolveDocumentListSkip,
  resolveDocumentListTake,
} from "@/app/documents/document-list-query";
import { findDocumentsQueryValidator } from "@/app/documents/document-list-validators";

const PAGE_SIZE_FOR_CLAMP = 25;

const BRANCH_SERVER_PAGE_QUERY_BASE = {
  pageMode: BranchListPageMode.Server,
  offset: 0,
  sortDir: BranchListSortDirection.Desc,
  sortKey: BranchListSortKey.LastActivity,
} as const;

describe("list endpoints accept the largest offered page size", () => {
  it("accepts the largest offered page size on GET /agent-sessions", () => {
    const result = agentSessionListQuerySchema.safeParse({
      limit: String(TABLE_PAGE_SIZE_MAX),
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data.limit).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("rejects one row past the largest offered page size on GET /agent-sessions", () => {
    const result = agentSessionListQuerySchema.safeParse({
      limit: String(TABLE_PAGE_SIZE_MAX + 1),
    });

    expect(result.success).toBe(false);
    expect(
      result.success ? [] : result.error.issues.map((i) => i.path)
    ).toEqual([["limit"]]);
  });

  it("keeps the Sessions service clamp level with the schema it sits behind", () => {
    const result = agentSessionListQuerySchema.safeParse({
      limit: String(SESSION_LIST_MAX_LIMIT),
      offset: String(SESSION_LIST_MAX_OFFSET),
    });

    expect(result.success && result.data.limit).toBe(SESSION_LIST_MAX_LIMIT);
  });

  it("accepts the largest offered page size on the Branches server page read", () => {
    const result = branchServerPageQuerySchema.safeParse({
      ...BRANCH_SERVER_PAGE_QUERY_BASE,
      limit: TABLE_PAGE_SIZE_MAX,
    });

    expect(result.success).toBe(true);
  });

  it("keeps the Branches aligned-offset rule satisfiable at the largest offered page size", () => {
    const result = branchServerPageQuerySchema.safeParse({
      ...BRANCH_SERVER_PAGE_QUERY_BASE,
      limit: TABLE_PAGE_SIZE_MAX,
      offset: TABLE_PAGE_SIZE_MAX,
    });

    expect(result.success).toBe(true);
  });

  it("accepts the largest offered page size on GET /branches", () => {
    const result = branchListQuerySchema.safeParse({
      limit: String(TABLE_PAGE_SIZE_MAX),
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data.limit).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("accepts the largest offered page size on a server-mode GET /branches read", () => {
    const result = branchListQuerySchema.safeParse({
      limit: String(TABLE_PAGE_SIZE_MAX),
      offset: String(TABLE_PAGE_SIZE_MAX),
      pageMode: BranchListPageMode.Server,
    });

    expect(result.success).toBe(true);
  });

  it("keeps the Branches service clamp level with the route it sits behind", () => {
    expect(clamp(TABLE_PAGE_SIZE_MAX, 1, BRANCH_LIST_MAX_LIMIT)).toBe(
      TABLE_PAGE_SIZE_MAX
    );
  });

  it("serves the largest offered page size unclamped on the document list read", () => {
    expect(resolveDocumentListTake(TABLE_PAGE_SIZE_MAX)).toBe(
      TABLE_PAGE_SIZE_MAX
    );
  });

  it("accepts the largest offered page size on GET /documents", () => {
    const result = findDocumentsQueryValidator.safeParse({
      limit: String(TABLE_PAGE_SIZE_MAX),
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data.limit).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("rejects one row past the largest offered page size on GET /documents", () => {
    const result = findDocumentsQueryValidator.safeParse({
      limit: String(TABLE_PAGE_SIZE_MAX + 1),
    });

    expect(result.success).toBe(false);
    expect(
      result.success ? [] : result.error.issues.map((issue) => issue.path)
    ).toEqual([["limit"]]);
  });

  it("floors the document page size at one row rather than serving an empty page", () => {
    expect(resolveDocumentListTake(0)).toBe(1);
    expect(resolveDocumentListTake(-25)).toBe(1);
  });

  it("floors the document offset at zero rather than paging backwards", () => {
    expect(resolveDocumentListSkip(PAGE_SIZE_FOR_CLAMP, -1)).toBe(0);
  });
});
