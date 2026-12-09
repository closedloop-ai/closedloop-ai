import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionTokenCountValue } from "../session-token-count-value";

function sharedEmptyGlyphClassName(): string {
  const { container, unmount } = render(<GridEmptyValue />);
  const className = container.querySelector("span")?.className;
  unmount();
  if (className === undefined) {
    throw new Error("GridEmptyValue did not render a span");
  }
  return className;
}

describe("SessionTokenCountValue", () => {
  it("renders a recorded counter localized", () => {
    const { container } = render(
      <SessionTokenCountValue usageRecorded value={1_204_000} />
    );
    expect(container.textContent).toBe("1,204,000");
  });

  it("keeps a per-counter zero as a measured zero when usage was recorded", () => {
    const { container } = render(
      <SessionTokenCountValue usageRecorded value={0} />
    );
    expect(container.textContent).toBe("0");
    expect(container.querySelector("span")).toBeNull();
  });

  it("renders the shared empty glyph for a counter the producer omitted", () => {
    const { container } = render(
      <SessionTokenCountValue usageRecorded value={null} />
    );
    expect(container.textContent).toBe("—");
    expect(container.querySelector("span")?.className).toBe(
      sharedEmptyGlyphClassName()
    );
  });

  it("renders the empty glyph for a zero when no usage was recorded at all", () => {
    const { container } = render(
      <SessionTokenCountValue usageRecorded={false} value={0} />
    );
    expect(container.textContent).toBe("—");
    expect(container.querySelector("[title]")).toBeNull();
  });
});
