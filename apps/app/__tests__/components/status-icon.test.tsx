import { StatusIcon } from "@repo/design-system/components/ui/status-icon";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("StatusIcon", () => {
  it("renders without crashing for every known status", () => {
    const knownStatuses = [
      "backlog",
      "todo",
      "started",
      "in-progress",
      "in-review",
      "executed",
      "complete",
      "wont-do",
      "failed",
      "decorative",
    ] as const;

    for (const status of knownStatuses) {
      const { container } = render(<StatusIcon size={16} status={status} />);
      expect(container.querySelector("svg")).not.toBeNull();
    }
  });

  it("renders without crashing when status is an unknown string", () => {
    const { container } = render(
      <StatusIcon
        size={16}
        status={"SOME_UNKNOWN_STATUS" as unknown as "backlog"}
      />
    );
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
