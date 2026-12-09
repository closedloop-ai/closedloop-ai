import { describe, expect, it } from "vitest";
import { serializeEditorMarkdown } from "./serialize-editor-markdown";

const GENERATED =
  "## Overview\n\n* First\n* Second\n\nClosing **bold** text.\n";
const SERIALIZED = "## Overview\n\n- First\n- Second\n\nClosing **bold** text.";

describe("serializeEditorMarkdown", () => {
  it("returns the editor's copy of generated markdown", () => {
    expect(serializeEditorMarkdown(GENERATED)).toBe(SERIALIZED);
  });

  it("is stable on its own output", () => {
    expect(serializeEditorMarkdown(SERIALIZED)).toBe(SERIALIZED);
  });
});
