import { describe, expect, it } from "vitest";
import {
  isArtifactRefContinuationPart,
  isArtifactRefPagePart,
} from "./artifact-ref-pages";

describe("isArtifactRefContinuationPart", () => {
  it("is true for a marked part past index 0", () => {
    expect(
      isArtifactRefContinuationPart({
        artifactRefsPaginated: true,
        chunk: { index: 1, total: 3 },
      })
    ).toBe(true);
  });

  it.each([
    {
      label: "page 0",
      artifactRefsPaginated: false,
      chunk: { index: 1, total: 3 },
    },
    {
      label: "a marked chunk 0",
      artifactRefsPaginated: true,
      chunk: { index: 0, total: 3 },
    },
    {
      label: "a marked unchunked payload",
      artifactRefsPaginated: true,
      chunk: null,
    },
    {
      label: "an index not below its total",
      artifactRefsPaginated: true,
      chunk: { index: 3, total: 3 },
    },
    {
      label: "no marker",
      artifactRefsPaginated: undefined,
      chunk: { index: 1, total: 3 },
    },
  ])("is false for $label", ({ artifactRefsPaginated, chunk }) => {
    expect(
      isArtifactRefContinuationPart({ artifactRefsPaginated, chunk })
    ).toBe(false);
  });
});

describe("isArtifactRefPagePart", () => {
  it.each([
    { artifactRefsPaginated: false, chunk: { index: 0, total: 3 } },
    { artifactRefsPaginated: true, chunk: { index: 2, total: 3 } },
  ])("is true for a page at %o", (part) => {
    expect(isArtifactRefPagePart(part)).toBe(true);
  });

  it.each([
    { artifactRefsPaginated: false, chunk: null },
    { artifactRefsPaginated: undefined, chunk: { index: 0, total: 3 } },
  ])("is false for %o", (part) => {
    expect(isArtifactRefPagePart(part)).toBe(false);
  });
});
