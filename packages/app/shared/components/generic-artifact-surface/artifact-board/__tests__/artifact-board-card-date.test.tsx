import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArtifactBoardCardDate } from "../artifact-board-card";

const NOW = new Date("2026-11-25T15:00:00.000Z");
const UPDATED = "2026-08-28T02:30:00.000Z";
const EXACT = "Aug 27, 2026 at 10:30 PM";

describe("ArtifactBoardCardDate", () => {
  const originalTz = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = "America/New_York";
  });

  afterEach(() => {
    restoreTimeZone(originalTz);
  });

  it("shows month and day in the viewer's zone, and the exact time to assistive tech", () => {
    const { container } = render(
      <ArtifactBoardCardDate now={NOW} value={UPDATED} />
    );

    const time = container.querySelector("time");
    expect(time).toHaveAttribute("datetime", UPDATED);
    expect(time).toHaveTextContent(`Aug 27${EXACT}`);
    expect(screen.getByText("Aug 27")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText(EXACT)).toHaveClass("sr-only");
  });

  it("shows the exact date and time in a tooltip on hover", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ArtifactBoardCardDate now={NOW} value={UPDATED} />
    );

    await user.hover(container.querySelector("time") as HTMLElement);

    expect(await screen.findByRole("tooltip")).toHaveTextContent(EXACT);
  });

  it("adds the year outside the current one", () => {
    render(
      <ArtifactBoardCardDate now={NOW} value="2025-08-28T02:30:00.000Z" />
    );

    expect(screen.getByText("Aug 27, 2025")).toBeInTheDocument();
    expect(screen.getByText("Aug 27, 2025 at 10:30 PM")).toHaveClass("sr-only");
  });

  it("draws a value that is not a date as given, with no tooltip", () => {
    const { container } = render(<ArtifactBoardCardDate value="-" />);

    expect(container).toHaveTextContent("-");
    expect(container.querySelector("time")).toBeNull();
  });

  it("draws nothing for no value", () => {
    const { container } = render(<ArtifactBoardCardDate value={null} />);

    expect(container.innerHTML).toBe("");
  });
});
