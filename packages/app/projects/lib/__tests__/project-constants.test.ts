import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { PROJECT_COMPLETION_ARTIFACT_TYPE } from "@repo/api/src/types/project";
import {
  DOCUMENT_TYPE_BADGE_LABELS,
  DOCUMENT_TYPE_LABELS,
  formatProjectCompletionSummary,
  PROJECT_COMPLETION_EMPTY_SUMMARY,
  PROJECT_COMPLETION_POPULATION_NOUN,
  PROJECT_COMPLETION_POPULATION_PARTS,
} from "@repo/app/projects/lib/project-constants";
import { describe, expect, test } from "vitest";

describe("artifact type labels (FEA-3954: Features → Issues copy)", () => {
  test("the FEATURE artifact type displays as 'Issue'", () => {
    expect(DOCUMENT_TYPE_LABELS[DocumentType.Feature]).toBe("Issue");
    expect(DOCUMENT_TYPE_BADGE_LABELS[DocumentType.Feature]).toBe("Issue");
  });

  test("other artifact type labels are unchanged", () => {
    expect(DOCUMENT_TYPE_LABELS[DocumentType.Prd]).toBe("PRD");
    expect(DOCUMENT_TYPE_LABELS[DocumentType.ImplementationPlan]).toBe(
      "Implementation Plan"
    );
    expect(DOCUMENT_TYPE_LABELS[DocumentType.Template]).toBe("Template");
    expect(DOCUMENT_TYPE_BADGE_LABELS[DocumentType.ImplementationPlan]).toBe(
      "Plan"
    );
  });
});

describe("project completion copy (ISS-4636)", () => {
  test("the counted population is DOCUMENT artifacts", () => {
    expect(PROJECT_COMPLETION_ARTIFACT_TYPE).toBe(ArtifactType.Document);
  });

  test("the noun names every product vocabulary that population spans", () => {
    const issueLabel = DOCUMENT_TYPE_LABELS[DocumentType.Feature];
    const documentLabel = DOCUMENT_TYPE_LABELS[DocumentType.Doc];

    expect(PROJECT_COMPLETION_POPULATION_NOUN).toContain(
      `${documentLabel.toLowerCase()}s`
    );
    expect(PROJECT_COMPLETION_POPULATION_NOUN).toContain(
      `${issueLabel.toLowerCase()}s`
    );
  });

  test("the noun claims nothing the percentage does not count", () => {
    expect(PROJECT_COMPLETION_POPULATION_NOUN).not.toContain("artifact");
    expect(PROJECT_COMPLETION_POPULATION_NOUN).not.toContain("branch");
    expect(PROJECT_COMPLETION_POPULATION_NOUN).not.toContain("session");
  });

  test("formats the ring summary from that noun, on the ring's own rule", () => {
    expect(formatProjectCompletionSummary(48.6)).toBe(
      `49% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`
    );
  });

  test("never says 100% while a document is outstanding (ISS-9922)", () => {
    expect(formatProjectCompletionSummary(99.5)).toBe(
      `99% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`
    );
    expect(formatProjectCompletionSummary(99.9)).toBe(
      `99% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`
    );
    expect(formatProjectCompletionSummary(100)).toBe(
      `100% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`
    );
  });

  test("says 0% for a sub-1% fraction rather than inventing a 1% (ISS-9922)", () => {
    expect(formatProjectCompletionSummary(0.4)).toBe(
      `0% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`
    );
    expect(formatProjectCompletionSummary(0)).toBe(
      `0% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`
    );
  });

  test("the empty summary names the same population parts and claims no percentage (ISS-4679)", () => {
    for (const part of PROJECT_COMPLETION_POPULATION_PARTS) {
      expect(PROJECT_COMPLETION_EMPTY_SUMMARY).toContain(part);
    }
    expect(PROJECT_COMPLETION_EMPTY_SUMMARY).not.toContain("0%");
    expect(PROJECT_COMPLETION_EMPTY_SUMMARY).not.toContain("complete");
  });

  test("the empty summary flips the conjunction under negation (ISS-4679)", () => {
    expect(PROJECT_COMPLETION_EMPTY_SUMMARY).toBe("No documents or issues yet");
    expect(PROJECT_COMPLETION_EMPTY_SUMMARY).not.toContain(
      PROJECT_COMPLETION_POPULATION_NOUN
    );
  });
});
