import { StatusIcon } from "@closedloop-ai/design-system/components/ui/status-icon";
import { FilledStatusCircle } from "@closedloop-ai/design-system/components/ui/status-icon-primitives";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const FILL_ATTRIBUTE_REGEX = /fill="[^"]*"/g;
const DESTRUCTIVE_FILL = 'fill="var(--destructive)"';

afterEach(cleanup);

describe("StatusIcon — the failed member (ISS-8692)", () => {
  it("names it 'Failed' without a caller-supplied label", () => {
    render(<StatusIcon size={16} status="failed" />);

    expect(screen.getByRole("img", { name: "Failed" })).toBeInTheDocument();
  });

  it("draws a different mark from wont-do, with fills erased", () => {
    render(<StatusIcon size={16} status="failed" />);
    const failedGeometry = geometryOf(
      screen.getByRole("img", { name: "Failed" })
    );
    cleanup();

    render(<StatusIcon size={16} status="wont-do" />);
    const wontDoGeometry = geometryOf(
      screen.getByRole("img", { name: "Won't do" })
    );

    expect(failedGeometry).not.toBe(wontDoGeometry);
  });

  it("draws a different mark from the exclamation Blocked and Changes requested use", () => {
    render(<StatusIcon size={16} status="failed" />);
    const failedGeometry = geometryOf(
      screen.getByRole("img", { name: "Failed" })
    );
    cleanup();

    render(
      <FilledStatusCircle
        fill="var(--warning)"
        glyph="exclamation"
        label="Blocked"
        size={16}
      />
    );
    const blockedGeometry = geometryOf(
      screen.getByRole("img", { name: "Blocked" })
    );

    expect(failedGeometry).not.toBe(blockedGeometry);
  });

  it("fills it with the danger token, where wont-do stays neutral", () => {
    render(<StatusIcon size={16} status="failed" />);
    const failedMark = screen.getByRole("img", { name: "Failed" }).innerHTML;
    cleanup();

    render(<StatusIcon size={16} status="wont-do" />);
    const wontDoMark = screen.getByRole("img", { name: "Won't do" }).innerHTML;

    expect(failedMark).toContain(DESTRUCTIVE_FILL);
    expect(wontDoMark).not.toContain(DESTRUCTIVE_FILL);
  });

  it("keeps caller spread overrides for the filled terminal mark", () => {
    render(<StatusIcon fill="rgb(10, 11, 12)" size={16} status="complete" />);

    expect(
      screen
        .getByRole("img", { name: "Complete" })
        .querySelector("circle")
        ?.getAttribute("fill")
    ).toBe("rgb(10, 11, 12)");
  });
});

function geometryOf(icon: HTMLElement): string {
  return icon.innerHTML.replace(FILL_ATTRIBUTE_REGEX, 'fill=""');
}

describe("StatusIcon — an out-of-union status (ISS-9557)", () => {
  it("names the fallback mark rather than shipping an unlabeled graphic", () => {
    render(<StatusIcon size={16} status={"NOT_A_STATUS" as "backlog"} />);

    expect(screen.getByRole("img", { name: "Status" })).toBeInTheDocument();
  });

  it("draws it as the muted marker, not as an empty To do ring", () => {
    render(<StatusIcon size={16} status={"NOT_A_STATUS" as "backlog"} />);

    const track = screen
      .getByRole("img", { name: "Status" })
      .querySelector("circle");

    expect(track?.getAttribute("stroke")).toBe("var(--muted-foreground)");
    expect(track?.getAttribute("stroke-width")).toBe("1.5");
  });

  it.each(["__proto__", "constructor", "toString"])(
    "treats prototype-chain status %s as unknown",
    (status) => {
      render(<StatusIcon size={16} status={status as "backlog"} />);

      expect(screen.getByRole("img", { name: "Status" })).toBeInTheDocument();
      const track = screen
        .getByRole("img", { name: "Status" })
        .querySelector("circle");
      expect(track?.getAttribute("stroke")).toBe("var(--muted-foreground)");
    }
  );
});
