import {
  DropdownMenu,
  DropdownMenuContent,
} from "@repo/design-system/components/ui/dropdown-menu";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../shared/api/api-error";
import type { AgentSessionQueryFilters } from "../../../data-source/agent-sessions-data-source";
import { sessionsExportPath } from "../../../data-source/agent-sessions-data-source";
import { SessionsCsvExportMenuItem } from "../sessions-csv-export-menu-item";
import {
  SESSIONS_EXPORT_CSV_FAILED_LABEL,
  SESSIONS_EXPORT_CSV_LABEL,
  SESSIONS_EXPORT_CSV_PENDING_LABEL,
  SESSIONS_EXPORT_CSV_UNAVAILABLE_LABEL,
} from "../sessions-options-menu";

const getText = vi.fn();

vi.mock("../../../../shared/api/use-api-client", () => ({
  useApiClient: () => ({ getText }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FILTERS: AgentSessionQueryFilters = {
  harnesses: ["claude"],
  startDate: "2026-08-01T00:00:00.000Z",
};

function renderRow() {
  return render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <SessionsCsvExportMenuItem filters={FILTERS} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("FEA-4217 — SessionsCsvExportMenuItem", () => {
  beforeEach(() => {
    getText.mockReset();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:lane3");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined
    );
  });

  it("exports the row's own filters when the reader picks it", async () => {
    const user = userEvent.setup();
    getText.mockResolvedValue("Date,User\n");
    renderRow();

    await user.click(
      screen.getByRole("menuitem", { name: SESSIONS_EXPORT_CSV_LABEL })
    );

    expect(getText).toHaveBeenCalledWith(sessionsExportPath(FILTERS));
  });

  it("says the export is running while the read is in flight", async () => {
    const user = userEvent.setup();
    let settle: (csv: string) => void = () => undefined;
    getText.mockReturnValue(
      new Promise<string>((resolve) => {
        settle = resolve;
      })
    );
    renderRow();

    await user.click(
      screen.getByRole("menuitem", { name: SESSIONS_EXPORT_CSV_LABEL })
    );

    expect(
      await screen.findByRole("menuitem", {
        name: SESSIONS_EXPORT_CSV_PENDING_LABEL,
      })
    ).toHaveAttribute("aria-disabled", "true");

    settle("Date,User\n");
    expect(
      await screen.findByRole("menuitem", { name: SESSIONS_EXPORT_CSV_LABEL })
    ).toBeInTheDocument();
  });

  it("says in WORDS that a transient failure can be retried", async () => {
    const user = userEvent.setup();
    getText.mockRejectedValue(new ApiError("upstream unavailable", 503));
    renderRow();

    await user.click(
      screen.getByRole("menuitem", { name: SESSIONS_EXPORT_CSV_LABEL })
    );

    expect(
      await screen.findByRole("menuitem", {
        name: SESSIONS_EXPORT_CSV_FAILED_LABEL,
      })
    ).toBeInTheDocument();
  });

  it("says in WORDS that a denied export cannot be retried", async () => {
    const user = userEvent.setup();
    getText.mockRejectedValue(new ApiError("forbidden", 403));
    renderRow();

    await user.click(
      screen.getByRole("menuitem", { name: SESSIONS_EXPORT_CSV_LABEL })
    );

    expect(
      await screen.findByRole("menuitem", {
        name: SESSIONS_EXPORT_CSV_UNAVAILABLE_LABEL,
      })
    ).toBeInTheDocument();
  });
});
