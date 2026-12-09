import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@repo/design-system/components/ui/sheet";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

describe("SheetContent hideClose", () => {
  afterEach(cleanup);

  it("renders the built-in close button by default", () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle className="sr-only">Panel</SheetTitle>
        </SheetContent>
      </Sheet>
    );

    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("omits the built-in close button when hideClose is set", () => {
    render(
      <Sheet open>
        <SheetContent hideClose>
          <SheetTitle className="sr-only">Panel</SheetTitle>
        </SheetContent>
      </Sheet>
    );

    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Panel" })).toBeInTheDocument();
  });
});
