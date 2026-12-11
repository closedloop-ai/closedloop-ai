import type { TableBulkActionOption } from "@repo/design-system/components/ui/table-bulk-actions";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BULK_TAG_ACTION_LABEL,
  TAG_SEARCH_EMPTY_LABEL,
  TAG_SEARCH_LABEL,
} from "../../lib/bulk-tag-labels";
import { BulkTagPicker } from "../bulk-tag-picker";

afterEach(cleanup);

const OPTIONS = [
  { id: "tag-a", label: "Backend" },
  { id: "tag-b", label: "Urgent" },
];

function Picker({
  onSelect,
  presentation,
}: {
  onSelect: (option: TableBulkActionOption) => Promise<boolean>;
  presentation: "button" | "rail";
}) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider>
      <BulkTagPicker
        isPending={false}
        onOpenChange={setOpen}
        onSelect={onSelect}
        open={open}
        options={OPTIONS}
        presentation={presentation}
      />
    </TooltipProvider>
  );
}

describe.each(["button", "rail"] as const)(
  "bulk tag search (%s)",
  (presentation) => {
    it("filters labels case-insensitively and submits the original id with Enter", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn().mockResolvedValue(true);
      render(<Picker onSelect={onSelect} presentation={presentation} />);
      await user.click(
        screen.getByRole("button", { name: BULK_TAG_ACTION_LABEL })
      );
      await user.type(
        screen.getByRole("textbox", { name: TAG_SEARCH_LABEL }),
        "uRG"
      );
      expect(
        screen.queryByRole("button", { name: OPTIONS[0].label })
      ).toBeNull();
      await user.keyboard("{Enter}");
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(OPTIONS[1]);
    });

    it("shows no results, supports arrow-to-option, and resets search on reopen", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn().mockResolvedValue(true);
      render(<Picker onSelect={onSelect} presentation={presentation} />);
      await user.click(
        screen.getByRole("button", { name: BULK_TAG_ACTION_LABEL })
      );
      const input = screen.getByRole("textbox", { name: TAG_SEARCH_LABEL });
      await user.type(input, "missing");
      expect(screen.getByText(TAG_SEARCH_EMPTY_LABEL)).toBeVisible();
      await user.keyboard("{Escape}");
      await user.click(
        screen.getByRole("button", { name: BULK_TAG_ACTION_LABEL })
      );
      expect(
        screen.getByRole("textbox", { name: TAG_SEARCH_LABEL })
      ).toHaveValue("");
      await user.keyboard("{ArrowDown}{Enter}");
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(OPTIONS[0]);
    });
  }
);
