import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

import { projectsService } from "../service";

describe("projectsService.calculateStatus", () => {
  it("returns null for an empty population (no documents/issues to complete)", () => {
    expect(projectsService.calculateStatus([])).toBeNull();
  });

  it("returns 0 (not null) when all document artifacts have non-terminal statuses", () => {
    const artifacts = [
      { status: DocumentStatus.Draft, subtype: DocumentType.Prd },
      { status: DocumentStatus.InReview, subtype: DocumentType.Prd },
      { status: DocumentStatus.ChangesRequested, subtype: DocumentType.Prd },
    ];
    expect(projectsService.calculateStatus(artifacts)).toBe(0);
  });

  it("returns 100 when all documents are in a terminal status (Approved/Executed/Obsolete)", () => {
    const artifacts = [
      { status: DocumentStatus.Approved, subtype: DocumentType.Prd },
      {
        status: DocumentStatus.Executed,
        subtype: DocumentType.ImplementationPlan,
      },
      { status: DocumentStatus.Obsolete, subtype: DocumentType.Prd },
    ];
    expect(projectsService.calculateStatus(artifacts)).toBe(100);
  });

  it("returns 100 when all features are terminal (Done/Canceled)", () => {
    const artifacts = [
      { status: IssueStatus.Done, subtype: DocumentType.Feature },
      { status: IssueStatus.Canceled, subtype: DocumentType.Feature },
    ];
    expect(projectsService.calculateStatus(artifacts)).toBe(100);
  });

  it("returns 50 for a mix of 2-of-4 terminal across documents and features", () => {
    const artifacts = [
      { status: DocumentStatus.Approved, subtype: DocumentType.Prd },
      { status: IssueStatus.Done, subtype: DocumentType.Feature },
      { status: DocumentStatus.Draft, subtype: DocumentType.Prd },
      { status: IssueStatus.Backlog, subtype: DocumentType.Feature },
    ];
    expect(projectsService.calculateStatus(artifacts)).toBe(50);
  });

  it("treats per-subtype terminal sets independently: a feature Approved-string is not terminal", () => {
    const artifacts = [
      { status: DocumentStatus.Approved, subtype: DocumentType.Feature },
      { status: IssueStatus.Done, subtype: DocumentType.Feature },
      { status: IssueStatus.Triage, subtype: DocumentType.Feature },
      { status: IssueStatus.InProgress, subtype: DocumentType.Feature },
    ];
    expect(projectsService.calculateStatus(artifacts)).toBe(25);
  });

  it("regression: document EXECUTED and APPROVED are both terminal post-PRD-495", () => {
    const artifacts = [
      {
        status: DocumentStatus.Executed,
        subtype: DocumentType.ImplementationPlan,
      },
      { status: DocumentStatus.Approved, subtype: DocumentType.Prd },
      { status: DocumentStatus.Draft, subtype: DocumentType.Prd },
      { status: DocumentStatus.InReview, subtype: DocumentType.Prd },
    ];
    expect(projectsService.calculateStatus(artifacts)).toBe(50);
  });
});

describe("projectsService.calculateStatus completeness reserve", () => {
  function population(completed: number, total: number) {
    return Array.from({ length: total }, (_unused, index) => ({
      status:
        index < completed ? DocumentStatus.Approved : DocumentStatus.Draft,
      subtype: DocumentType.Prd,
    }));
  }

  it("sends 99, not 100, for 199 of 200 documents", () => {
    expect(projectsService.calculateStatus(population(199, 200))).toBe(99);
  });

  it("sends 99, not 100, for 249 of 250 documents", () => {
    expect(projectsService.calculateStatus(population(249, 250))).toBe(99);
  });

  it("sends 99, not 100, for 999 of 1000 documents", () => {
    expect(projectsService.calculateStatus(population(999, 1000))).toBe(99);
  });

  it("still sends 100 when the population is genuinely exhausted", () => {
    expect(projectsService.calculateStatus(population(200, 200))).toBe(100);
  });

  it("leaves the ratios round and floor already agreed on alone", () => {
    expect(projectsService.calculateStatus(population(249, 251))).toBe(99);
    expect(projectsService.calculateStatus(population(99, 100))).toBe(99);
  });

  it("leaves the mid-range exactly where it already was", () => {
    expect(projectsService.calculateStatus(population(2, 3))).toBe(67);
    expect(projectsService.calculateStatus(population(7, 9))).toBe(78);
  });

  it("sends 0, not an invented 1, for 1 of 250 documents", () => {
    expect(projectsService.calculateStatus(population(1, 250))).toBe(0);
    expect(projectsService.calculateStatus(population(1, 1000))).toBe(0);
  });

  it("still sends 0 when nothing has reached a terminal status", () => {
    expect(projectsService.calculateStatus(population(0, 250))).toBe(0);
  });

  it("does not drop a whole percent to binary floating point", () => {
    expect(projectsService.calculateStatus(population(29, 100))).toBe(29);
    expect(projectsService.calculateStatus(population(29, 50))).toBe(58);
  });
});
