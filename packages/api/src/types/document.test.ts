import { describe, expect, it } from "vitest";
import { ArtifactSectionOrdering } from "./artifact-group-by-mode";
import {
  buildDocumentListContinuationHeaders,
  buildScopedDocumentPath,
  type CreateDocumentInput,
  type CreateDocumentRequestBody,
  DOCUMENT_LIST_CONTINUATION_HEADERS,
  DOCUMENT_LIST_MAX_OFFSET,
  DOCUMENT_ROUTE_PREFIX,
  DOCUMENT_TYPE_OPTIONS,
  DocumentType,
  DocumentTypeAlias,
  type FindDocumentsOptions,
  getRoutePrefixForType,
  isProjectOptionalDocumentType,
  LEGACY_TYPE_ROUTE_PREFIXES,
  normalizeDocumentListResponse,
  TYPE_ROUTE_PREFIX,
} from "./document";

describe("DocumentType DOC re-export + route prefix (FEA-3949)", () => {
  it("re-exports DOC as a DocumentType member", () => {
    expect(DocumentType.Doc).toBe("DOC");
    expect(DOCUMENT_TYPE_OPTIONS).toContain(DocumentType.Doc);
  });

  it("maps DocumentType.Doc to the documents route prefix", () => {
    expect(TYPE_ROUTE_PREFIX[DocumentType.Doc]).toBe("documents");
    expect(getRoutePrefixForType(DocumentType.Doc)).toBe("documents");
  });
});

describe("request contracts accept the ISSUE type alias (ISS-4397)", () => {
  it("CreateDocumentInput.type accepts ISSUE", () => {
    const input: CreateDocumentInput = {
      projectId: "project-id",
      type: DocumentTypeAlias.Issue,
      title: "Issue via the ISSUE alias",
      content: "",
    };
    expect(input.type).toBe(DocumentTypeAlias.Issue);
  });

  it("CreateDocumentRequestBody.type accepts ISSUE (inherited)", () => {
    const body: CreateDocumentRequestBody = {
      projectId: "project-id",
      type: DocumentTypeAlias.Issue,
      title: "Issue via the ISSUE alias",
      content: "",
    };
    expect(body.type).toBe(DocumentTypeAlias.Issue);
  });

  it("FindDocumentsOptions.type accepts ISSUE", () => {
    const options: FindDocumentsOptions = { type: DocumentTypeAlias.Issue };
    expect(options.type).toBe(DocumentTypeAlias.Issue);
  });

  it("request contracts still accept the canonical FEATURE type (compat)", () => {
    const input: CreateDocumentInput = {
      projectId: "project-id",
      type: DocumentType.Feature,
      title: "Feature via the canonical type",
      content: "",
    };
    const options: FindDocumentsOptions = { type: DocumentType.Feature };
    expect(input.type).toBe(DocumentType.Feature);
    expect(options.type).toBe(DocumentType.Feature);
  });
});

describe("normalizeDocumentListResponse (ISS-4576)", () => {
  it("passes a well-formed envelope through unchanged", () => {
    const envelope = {
      items: [{ id: "1" }, { id: "2" }],
      total: 137,
      limit: 50,
      offset: 50,
      hasMore: true,
    };

    const result = normalizeDocumentListResponse(envelope);

    expect(result.items).toHaveLength(2);
    expect(result.total).toBe(137);
    expect(result.limit).toBe(50);
    expect(result.offset).toBe(50);
    expect(result.hasMore).toBe(true);
  });

  it("folds a legacy bare array (old server) into an honest one-page envelope", () => {
    const legacyArray = [{ id: "1" }, { id: "2" }, { id: "3" }];

    const result = normalizeDocumentListResponse(legacyArray);

    expect(result.items).toHaveLength(3);
    expect(result.total).toBe(3);
    expect(result.limit).toBeNull();
    expect(result.offset).toBe(0);
    expect(result.hasMore).toBe(false);
  });

  it("folds an empty legacy array into an honest empty page (not a truncated one)", () => {
    const result = normalizeDocumentListResponse([]);

    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.hasMore).toBe(false);
  });

  it("degrades a malformed body to a safe empty page rather than throwing", () => {
    const result = normalizeDocumentListResponse({ unexpected: "shape" });

    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.limit).toBeNull();
    expect(result.hasMore).toBe(false);
  });

  it("degrades a null/undefined body to a safe empty page", () => {
    expect(normalizeDocumentListResponse(null).items).toEqual([]);
    expect(normalizeDocumentListResponse(undefined).total).toBe(0);
  });

  it("carries every section-paged field off a grouped envelope", () => {
    const result = normalizeDocumentListResponse({
      items: [{ id: "a" }],
      total: 9,
      limit: 2,
      offset: 0,
      hasMore: true,
      pageIndex: 3,
      rowsBefore: 7,
      totalPages: 5,
      ordering: ArtifactSectionOrdering.RootFirst,
      sections: [{ documentIds: ["a"], total: 4, continued: true }],
    });

    expect(result.pageIndex).toBe(3);
    expect(result.rowsBefore).toBe(7);
    expect(result.totalPages).toBe(5);
    expect(result.ordering).toBe(ArtifactSectionOrdering.RootFirst);
    expect(result.sections).toEqual([
      { documentIds: ["a"], total: 4, continued: true },
    ]);
  });

  it("keeps the page when the server names an ordering this bundle does not know", () => {
    const result = normalizeDocumentListResponse({
      items: [{ id: "a" }, { id: "b" }],
      total: 2,
      limit: 50,
      offset: 0,
      hasMore: false,
      ordering: "ordering-from-a-newer-server",
      sections: [{ documentIds: ["a", "b"], total: 2, continued: false }],
    });

    expect(result.items).toHaveLength(2);
    expect(result.total).toBe(2);
    expect(result.sections).toHaveLength(1);
    expect("ordering" in result).toBe(false);
  });

  it("leaves the section-paged keys absent on a row-paged envelope", () => {
    const result = normalizeDocumentListResponse({
      items: [{ id: "a" }],
      total: 9,
      limit: 2,
      offset: 4,
      hasMore: true,
    });

    expect(Object.keys(result).sort()).toEqual([
      "hasMore",
      "items",
      "limit",
      "offset",
      "total",
    ]);
  });
});

describe("getRoutePrefixForType (templates)", () => {
  it("returns null for a template, which has no detail route", () => {
    expect(getRoutePrefixForType(DocumentType.Template)).toBeNull();
  });
});

describe("getRoutePrefixForType (ISS-12855)", () => {
  it.each([
    DocumentType.Prd,
    DocumentType.ImplementationPlan,
    DocumentType.Feature,
    DocumentType.Doc,
  ])("routes %s under the documents prefix", (type) => {
    expect(getRoutePrefixForType(type)).toBe(DOCUMENT_ROUTE_PREFIX);
  });

  it("keeps every retired per-type prefix in LEGACY_TYPE_ROUTE_PREFIXES", () => {
    expect(Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat().sort()).toEqual([
      "features",
      "implementation-plans",
      "issues",
      "prds",
    ]);
  });
});

describe("buildScopedDocumentPath (ISS-7030)", () => {
  it("prefixes the path with the org slug when provided", () => {
    expect(buildScopedDocumentPath("prds", "my-doc", "acme")).toBe(
      "/acme/prds/my-doc"
    );
  });

  it("omits the org segment when orgSlug is not provided", () => {
    expect(buildScopedDocumentPath("prds", "my-doc")).toBe("/prds/my-doc");
  });
});

describe("isProjectOptionalDocumentType (ISS-7030)", () => {
  it("returns true for DOC, an org-level type", () => {
    expect(isProjectOptionalDocumentType(DocumentType.Doc)).toBe(true);
  });

  it("returns true for TEMPLATE, an org-level type", () => {
    expect(isProjectOptionalDocumentType(DocumentType.Template)).toBe(true);
  });

  it("returns false for PRD, a project-bound type", () => {
    expect(isProjectOptionalDocumentType(DocumentType.Prd)).toBe(false);
  });
});

describe("buildDocumentListContinuationHeaders", () => {
  it("includes NextOffset when more rows exist and the next offset is fetchable", () => {
    const headers = buildDocumentListContinuationHeaders({
      total: 50,
      offset: 0,
      pageCount: 25,
      hasMore: true,
    });
    expect(headers).toEqual({
      [DOCUMENT_LIST_CONTINUATION_HEADERS.Total]: "50",
      [DOCUMENT_LIST_CONTINUATION_HEADERS.HasMore]: "true",
      [DOCUMENT_LIST_CONTINUATION_HEADERS.NextOffset]: "25",
    });
  });

  it("omits NextOffset when hasMore is false, even if pageCount could advance an offset", () => {
    const headers = buildDocumentListContinuationHeaders({
      total: 25,
      offset: 0,
      pageCount: 25,
      hasMore: false,
    });
    expect(headers).toEqual({
      [DOCUMENT_LIST_CONTINUATION_HEADERS.Total]: "25",
      [DOCUMENT_LIST_CONTINUATION_HEADERS.HasMore]: "false",
    });
    expect(DOCUMENT_LIST_CONTINUATION_HEADERS.NextOffset in headers).toBe(
      false
    );
  });

  it("includes NextOffset past DOCUMENT_LIST_MAX_OFFSET, which the endpoint now serves (ISS-11161)", () => {
    const headers = buildDocumentListContinuationHeaders({
      total: DOCUMENT_LIST_MAX_OFFSET + 100,
      offset: DOCUMENT_LIST_MAX_OFFSET - 10,
      pageCount: 25,
      hasMore: true,
    });
    expect(headers[DOCUMENT_LIST_CONTINUATION_HEADERS.HasMore]).toBe("true");
    expect(headers[DOCUMENT_LIST_CONTINUATION_HEADERS.NextOffset]).toBe(
      String(DOCUMENT_LIST_MAX_OFFSET + 15)
    );
  });
});
