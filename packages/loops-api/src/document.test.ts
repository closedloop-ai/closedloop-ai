import { describe, expect, it } from "vitest";
import {
  DOCUMENT_TYPE_INPUT_OPTIONS,
  DOCUMENT_TYPE_INPUT_TO_CANONICAL,
  DOCUMENT_TYPE_OPTIONS,
  DocumentStatus,
  DocumentType,
  DocumentTypeAlias,
  type DocumentTypeInput,
  fallbackStatusForSubtype,
  IssueStatus,
  isIssueLifecycleSubtype,
  isTerminalStatusForSubtype,
  normalizeDocumentType,
  statusOptionsForSubtype,
} from "./document";

describe("DocumentType DOC subtype (FEA-3949)", () => {
  it("exposes DOC as a DocumentType member", () => {
    expect(DocumentType.Doc).toBe("DOC");
  });

  it("includes DOC in DOCUMENT_TYPE_OPTIONS", () => {
    expect(DOCUMENT_TYPE_OPTIONS).toContain(DocumentType.Doc);
  });

  it("selects the DocumentStatus vocabulary for DOC (not IssueStatus)", () => {
    const options = statusOptionsForSubtype(DocumentType.Doc);
    expect(options).toContain(DocumentStatus.Draft);
    expect(options).not.toContain(IssueStatus.Backlog);
  });

  it("falls back to DRAFT for a DOC with an out-of-contract status", () => {
    expect(fallbackStatusForSubtype(DocumentType.Doc)).toBe(
      DocumentStatus.Draft
    );
  });

  it("treats APPROVED as terminal for DOC and DRAFT as non-terminal", () => {
    expect(
      isTerminalStatusForSubtype(DocumentType.Doc, DocumentStatus.Approved)
    ).toBe(true);
    expect(
      isTerminalStatusForSubtype(DocumentType.Doc, DocumentStatus.Draft)
    ).toBe(false);
  });
});

describe("ISSUE input alias (ISS-4397)", () => {
  it("includes both ISSUE and FEATURE in DOCUMENT_TYPE_INPUT_OPTIONS", () => {
    expect(DOCUMENT_TYPE_INPUT_OPTIONS).toContain(DocumentTypeAlias.Issue);
    expect(DOCUMENT_TYPE_INPUT_OPTIONS).toContain(DocumentType.Feature);
  });

  it("keeps ISSUE OUT of the persisted DOCUMENT_TYPE_OPTIONS", () => {
    const persisted: readonly string[] = DOCUMENT_TYPE_OPTIONS;
    expect(persisted).not.toContain(DocumentTypeAlias.Issue);
    expect(persisted).toContain(DocumentType.Feature);
  });

  it("normalizes ISSUE to the persisted FEATURE subtype", () => {
    expect(normalizeDocumentType(DocumentTypeAlias.Issue)).toBe(
      DocumentType.Feature
    );
  });

  it("returns every canonical DocumentType unchanged when normalizing", () => {
    for (const type of DOCUMENT_TYPE_OPTIONS) {
      expect(normalizeDocumentType(type)).toBe(type);
    }
  });

  it("maps every input type to a persisted DocumentType via the exhaustive record", () => {
    for (const input of DOCUMENT_TYPE_INPUT_OPTIONS) {
      const canonical = DOCUMENT_TYPE_INPUT_TO_CANONICAL[input];
      expect(DOCUMENT_TYPE_OPTIONS).toContain(canonical);
    }
  });

  it("keeps a compile-time exhaustive keys-covered guard over the input record", () => {
    const keysCovered: Record<DocumentTypeInput, DocumentType> =
      DOCUMENT_TYPE_INPUT_TO_CANONICAL;
    expect(Object.keys(keysCovered).sort()).toEqual(
      [...DOCUMENT_TYPE_INPUT_OPTIONS].sort()
    );
  });
});

describe("stored ISSUE follows the Issue lifecycle (FEA-3956)", () => {
  it("classifies both FEATURE and a stray stored ISSUE as the Issue lifecycle", () => {
    expect(isIssueLifecycleSubtype(DocumentType.Feature)).toBe(true);
    expect(isIssueLifecycleSubtype(DocumentTypeAlias.Issue)).toBe(true);
    expect(isIssueLifecycleSubtype(DocumentType.Prd)).toBe(false);
  });

  it("selects the IssueStatus vocabulary for a stored ISSUE (not DocumentStatus)", () => {
    const options = statusOptionsForSubtype(DocumentTypeAlias.Issue);
    expect(options).toContain(IssueStatus.Backlog);
    expect(options).not.toContain(DocumentStatus.Draft);
  });

  it("treats DONE as terminal and APPROVED as non-terminal for a stored ISSUE", () => {
    expect(
      isTerminalStatusForSubtype(DocumentTypeAlias.Issue, IssueStatus.Done)
    ).toBe(true);
    expect(
      isTerminalStatusForSubtype(
        DocumentTypeAlias.Issue,
        DocumentStatus.Approved
      )
    ).toBe(false);
  });

  it("falls back to BACKLOG for a stored ISSUE with an out-of-contract status", () => {
    expect(fallbackStatusForSubtype(DocumentTypeAlias.Issue)).toBe(
      IssueStatus.Backlog
    );
  });
});
