import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { badgeVariants } from "../components/ui/badge";
import { buttonVariants } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { INVALID_STATE_UTILITIES } from "../components/ui/invalid-state";
import { RadioGroup, RadioGroupItem } from "../components/ui/radio-group";
import { Select, SelectTrigger } from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { toggleVariants } from "../components/ui/toggle";

const WHITESPACE_PATTERN = /\s+/;

describe("shared aria-invalid treatment", () => {
  it("is composed by every primitive that carries the invalid state", () => {
    const primitives = invalidStatePrimitives();
    expect(primitives).toHaveLength(8);
    const utilities = INVALID_STATE_UTILITIES.split(" ");
    expect(utilities.length).toBeGreaterThan(1);
    for (const [name, className] of primitives) {
      expect(className.split(WHITESPACE_PATTERN), name).toEqual(
        expect.arrayContaining(utilities)
      );
    }
  });
});

function invalidStatePrimitives(): readonly (readonly [string, string])[] {
  return [
    ["Button", buttonVariants()],
    ["Badge", badgeVariants()],
    ["Toggle", toggleVariants()],
    ["Input", renderedClassName(<Input aria-invalid />, "input")],
    ["Textarea", renderedClassName(<Textarea aria-invalid />, "textarea")],
    ["Checkbox", renderedClassName(<Checkbox aria-invalid />, "checkbox")],
    [
      "RadioGroupItem",
      renderedClassName(
        <RadioGroup>
          <RadioGroupItem value="one" />
        </RadioGroup>,
        "radio-group-item"
      ),
    ],
    [
      "SelectTrigger",
      renderedClassName(
        <Select>
          <SelectTrigger />
        </Select>,
        "select-trigger"
      ),
    ],
  ];
}

function renderedClassName(element: ReactElement, slot: string): string {
  const { container, unmount } = render(element);
  const rendered = container.querySelector(`[data-slot="${slot}"]`);
  if (rendered === null) {
    throw new Error(`No [data-slot="${slot}"] element rendered`);
  }
  const { className } = rendered as HTMLElement;
  unmount();
  return className;
}
