import { describe, expect, it } from "vitest";
import { importGDriveContextValidator } from "@/app/documents/[id]/context-attachments/validators";

describe("importGDriveContextValidator", () => {
  const validInput = {
    docIds: ["doc-abc123", "doc-def456"],
    projectId: "550e8400-e29b-41d4-a716-446655440000",
  };

  it("accepts a valid payload with multiple docIds", () => {
    const result = importGDriveContextValidator.safeParse(validInput);
    expect(result.success).toBe(true);
  });

  it("accepts a valid payload with a single docId", () => {
    const result = importGDriveContextValidator.safeParse({
      ...validInput,
      docIds: ["single-doc"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty docIds array", () => {
    const result = importGDriveContextValidator.safeParse({
      ...validInput,
      docIds: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a docIds array containing an empty string", () => {
    const result = importGDriveContextValidator.safeParse({
      ...validInput,
      docIds: [""],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-UUID projectId", () => {
    const result = importGDriveContextValidator.safeParse({
      ...validInput,
      projectId: "not-a-uuid",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing projectId", () => {
    const { projectId: _projectId, ...withoutProject } = validInput;
    const result = importGDriveContextValidator.safeParse(withoutProject);
    expect(result.success).toBe(false);
  });

  it("rejects a missing docIds field", () => {
    const { docIds: _docIds, ...withoutDocIds } = validInput;
    const result = importGDriveContextValidator.safeParse(withoutDocIds);
    expect(result.success).toBe(false);
  });
});
