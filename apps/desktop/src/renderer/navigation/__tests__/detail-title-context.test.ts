import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  DetailTitleProvider,
  detailTitleKey,
  resolveDetailAncestors,
  resolveDetailTitle,
  useDetailTitle,
  usePublishDetailTitle,
} from "../detail-title-context";

describe("detailTitleKey", () => {
  it("namespaces ids by kind so a session and branch id never collide", () => {
    expect(detailTitleKey("session", "x")).toBe("session:x");
    expect(detailTitleKey("branch", "x")).toBe("branch:x");
    expect(detailTitleKey("session", "x")).not.toBe(
      detailTitleKey("branch", "x")
    );
  });
});

describe("resolveDetailTitle", () => {
  const sessionKey = detailTitleKey("session", "s-1");
  const branchKey = detailTitleKey("branch", "b-1");

  it("returns the published title when its key matches the active detail", () => {
    expect(
      resolveDetailTitle({ key: sessionKey, title: "Session One" }, sessionKey)
    ).toBe("Session One");
  });

  it("returns null when the published key belongs to a different detail", () => {
    expect(
      resolveDetailTitle({ key: sessionKey, title: "Session One" }, branchKey)
    ).toBeNull();
  });

  it("returns null on a list page (no active detail key)", () => {
    expect(
      resolveDetailTitle({ key: sessionKey, title: "Session One" }, null)
    ).toBeNull();
  });

  it("returns null while the matching detail is still loading its name", () => {
    expect(
      resolveDetailTitle({ key: sessionKey, title: null }, sessionKey)
    ).toBeNull();
  });
});

describe("resolveDetailAncestors", () => {
  const documentKey = detailTitleKey("document", "DOC-1");
  const otherKey = detailTitleKey("document", "DOC-2");
  const ancestors = [{ label: "Platform", href: "/teams/t-1/projects" }];

  it("returns the published ancestors only for the detail that published them", () => {
    const published = { key: documentKey, title: "DOC-1 Notes", ancestors };

    expect(resolveDetailAncestors(published, documentKey)).toEqual(ancestors);
    expect(resolveDetailAncestors(published, otherKey)).toEqual([]);
    expect(resolveDetailAncestors(published, null)).toEqual([]);
  });
});

describe("usePublishDetailTitle", () => {
  function renderPublisher(initial: readonly { label: string }[]) {
    return renderHook(
      ({ ancestors }) => {
        usePublishDetailTitle("document:DOC-1", "DOC-1 Notes", true, ancestors);
        return useDetailTitle();
      },
      { initialProps: { ancestors: initial }, wrapper: DetailTitleProvider }
    );
  }

  it("does not republish for a new but equal ancestors array", () => {
    const { result, rerender } = renderPublisher([{ label: "Platform" }]);
    const published = result.current;

    rerender({ ancestors: [{ label: "Platform" }] });

    expect(result.current).toBe(published);
  });

  it("republishes when the ancestors change", () => {
    const { result, rerender } = renderPublisher([{ label: "Platform" }]);

    rerender({ ancestors: [{ label: "Payments" }] });

    expect(result.current.ancestors).toEqual([{ label: "Payments" }]);
  });
});
