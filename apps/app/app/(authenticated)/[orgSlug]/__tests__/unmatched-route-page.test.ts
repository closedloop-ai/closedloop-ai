import { notFound } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import UnmatchedOrgRoutePage from "../[...unmatched]/page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
}));

describe("[orgSlug]/[...unmatched] catch-all", () => {
  beforeEach(() => {
    vi.mocked(notFound).mockClear();
  });

  it("raises notFound() so the in-shell 404 boundary renders", () => {
    expect(() => UnmatchedOrgRoutePage()).toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;404"
    );
    expect(notFound).toHaveBeenCalledTimes(1);
  });
});
