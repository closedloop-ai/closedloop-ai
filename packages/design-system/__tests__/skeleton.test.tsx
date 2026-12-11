import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("Skeleton", () => {
  it("ISS-14138 stops pulsing for reduced-motion users", () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild).toHaveClass(
      "animate-pulse",
      "motion-reduce:animate-none"
    );
  });
});
