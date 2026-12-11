import { ReadSource, readSourceValues } from "@repo/api/src/types/read-source";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { describeReadSource, ReadSourceBadge } from "../read-source-badge";

describe("ReadSourceBadge", () => {
  it("renders the correct label + data-source for each source", () => {
    const expectations: Record<ReadSource, string> = {
      [ReadSource.Local]: "Local",
      [ReadSource.Cloud]: "Cloud",
      [ReadSource.Fallback]: "Fallback",
    };

    for (const source of readSourceValues) {
      const { unmount } = render(<ReadSourceBadge readSource={source} />);
      const badge = screen.getByTestId("read-source-badge");
      expect(badge).toHaveTextContent(expectations[source]);
      expect(badge).toHaveAttribute("data-read-source", source);
      unmount();
    }
  });

  it("renders nothing for an unknown (undefined) source instead of guessing", () => {
    render(<ReadSourceBadge readSource={undefined} />);
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });

  it("never mislabels a source — cloud rows never render a local badge", () => {
    render(<ReadSourceBadge readSource={ReadSource.Cloud} />);
    const badge = screen.getByTestId("read-source-badge");
    expect(badge).toHaveTextContent("Cloud");
    expect(badge).not.toHaveTextContent("Local");
    expect(badge).not.toHaveTextContent("Fallback");
  });

  const ENGINEERING_INTERNAL_TERMS = [
    "bug",
    "backend",
    "projection",
    "collector",
    "sync gap",
    "local data",
  ];

  it("never narrates our internal fault taxonomy to a user", () => {
    for (const source of readSourceValues) {
      const copy = describeReadSource(source).toLowerCase();
      for (const term of ENGINEERING_INTERNAL_TERMS) {
        expect(copy).not.toContain(term);
      }
      expect(copy.length).toBeGreaterThan(20);
    }
  });

  it("scopes the sentence to the surface noun the toolbar passes", () => {
    expect(describeReadSource(ReadSource.Local, "sessions")).toBe(
      `Sessions: ${describeReadSource(ReadSource.Local)}`
    );
  });

  it("renders that same sentence in the tooltip it is written for", async () => {
    render(<ReadSourceBadge readSource={ReadSource.Cloud} />);
    fireEvent.focus(screen.getByTestId("read-source-badge"));
    const tooltip = await screen.findAllByText(
      describeReadSource(ReadSource.Cloud)
    );
    expect(tooltip.length).toBeGreaterThan(0);
  });
});
