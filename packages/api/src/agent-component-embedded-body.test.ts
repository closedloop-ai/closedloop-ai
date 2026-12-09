import { describe, expect, it } from "vitest";
import { harnessEmbeddedDefinitionBody } from "./agent-component-embedded-body.ts";

describe("harnessEmbeddedDefinitionBody", () => {
  it("drops the leading frontmatter block and the whitespace after it", () => {
    expect(
      harnessEmbeddedDefinitionBody("---\nname: review\n---\n\n# Review\n")
    ).toBe("# Review\n");
  });

  it("keeps a file without frontmatter, less its leading whitespace", () => {
    expect(harnessEmbeddedDefinitionBody("\n  # Review\n---\n")).toBe(
      "# Review\n---\n"
    );
  });
});
