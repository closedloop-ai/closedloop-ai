import {
  DataSyncLevel,
  RECOMMENDED_DATA_SYNC_LEVEL,
} from "@repo/api/src/types/data-sync-level";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataSyncLevelPicker } from "../../../shared/components/data-sync-level-picker";
import {
  DATA_SYNC_LEVEL_COPY,
  SYNC_LEVEL_GROUP_LABEL,
} from "../../../shared/lib/data-sync-copy";
import { SYNC_CONSENT_LEVELS, SyncConsent } from "../sync-consent";

const HEADING = /choose what syncs to the cloud/i;
const CONTINUE = /^continue$/i;
const FULL_OPTION = /full transcripts/i;
const METADATA_OPTION = /metadata only/i;
const OFF_OPTION = /^off\b/i;
const PROMPTS_LINE = /prompts & completions/i;
const SESSION_SHAPE_LINE = /session shape, timing & cost/i;
const TOOL_ACTIVITY_LINE = /tool-call activity/i;
const TOOL_CONTENT_LINE = /tool inputs & file contents/i;
const FULL_CAVEAT =
  /transcripts, prompts, and file contents sync to the cloud/i;
const OFF_CAVEAT = /won't be able to sync across machines/i;
const ANY_CAVEAT = /for complete analysis|sync across machines/i;
const RECOMMENDED_BADGE = /recommended/i;
const SYNCS_TO_CLOUD = /syncs to cloud/i;
const STAYS_ON_DEVICE = /stays on this device/i;

describe("SyncConsent", () => {
  it("requires a choice even when a level is recommended", () => {
    expect(RECOMMENDED_DATA_SYNC_LEVEL).toBe(DataSyncLevel.Full);
    render(<SyncConsent onConfirm={vi.fn()} />);
    expect(screen.getByRole("radio", { name: FULL_OPTION })).not.toBeChecked();
  });

  it("uses canonical DataSyncLevel values, not the legacy tier vocabulary", () => {
    expect(RECOMMENDED_DATA_SYNC_LEVEL).not.toBe("local");
  });

  it("renders the heading", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    expect(screen.getByRole("heading", { name: HEADING })).toBeInTheDocument();
  });

  it("starts with no selected level", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    const full = screen.getByRole("radio", { name: FULL_OPTION });
    const metadata = screen.getByRole("radio", { name: METADATA_OPTION });
    const off = screen.getByRole("radio", { name: OFF_OPTION });
    expect(full).not.toBeChecked();
    expect(metadata).not.toBeChecked();
    expect(off).not.toBeChecked();
  });

  it("marks the most-permissive level with a single Recommended badge", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    const badges = screen.getAllByText(RECOMMENDED_BADGE);
    expect(badges).toHaveLength(1);
    const fullOption = screen
      .getByRole("radio", { name: FULL_OPTION })
      .closest("label");
    expect(fullOption).not.toBeNull();
    if (fullOption) {
      expect(
        within(fullOption).getByText(RECOMMENDED_BADGE)
      ).toBeInTheDocument();
    }
  });

  it("renders each level's per-line data breakdown (FEA-4055)", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    expect(screen.getAllByText(PROMPTS_LINE)).toHaveLength(3);
    expect(screen.getAllByText(SESSION_SHAPE_LINE)).toHaveLength(3);
    expect(screen.getAllByText(TOOL_ACTIVITY_LINE)).toHaveLength(3);
    expect(screen.getAllByText(TOOL_CONTENT_LINE)).toHaveLength(3);
  });

  it("splits tool-call activity from tool inputs/file contents so metadata is honest", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    const metadataOption = screen
      .getByRole("radio", { name: METADATA_OPTION })
      .closest("label");
    expect(metadataOption).not.toBeNull();
    if (metadataOption) {
      const activity = within(metadataOption).getByText(TOOL_ACTIVITY_LINE);
      const contents = within(metadataOption).getByText(TOOL_CONTENT_LINE);
      expect(activity.textContent).toMatch(SYNCS_TO_CLOUD);
      expect(contents.textContent).toMatch(STAYS_ON_DEVICE);
    }
  });

  it("exposes each data line's egress status to assistive tech (FEA-4055)", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    expect(screen.getAllByText(SYNCS_TO_CLOUD)).toHaveLength(6);
    expect(screen.getAllByText(STAYS_ON_DEVICE)).toHaveLength(6);
  });

  it("renders per-level caveats for full and off but not metadata", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    expect(screen.getByText(FULL_CAVEAT)).toBeInTheDocument();
    expect(screen.getByText(OFF_CAVEAT)).toBeInTheDocument();
    const metadataOption = screen
      .getByRole("radio", { name: METADATA_OPTION })
      .closest("label");
    expect(metadataOption).not.toBeNull();
    if (metadataOption) {
      expect(within(metadataOption).queryByText(ANY_CAVEAT)).toBeNull();
    }
  });

  it("toggles selection independently between levels", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    const full = screen.getByRole("radio", { name: FULL_OPTION });
    const off = screen.getByRole("radio", { name: OFF_OPTION });
    fireEvent.click(full);
    expect(full).toBeChecked();
    expect(off).not.toBeChecked();
    fireEvent.click(off);
    expect(off).toBeChecked();
    expect(full).not.toBeChecked();
  });

  it("does not confirm an unanswered policy", () => {
    const onConfirm = vi.fn();
    render(<SyncConsent onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: CONTINUE }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("threads a narrower level into the confirm payload after the user opts down", () => {
    const onConfirm = vi.fn();
    render(<SyncConsent onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("radio", { name: OFF_OPTION }));
    fireEvent.click(screen.getByRole("button", { name: CONTINUE }));
    expect(onConfirm).toHaveBeenCalledWith(DataSyncLevel.Off);
  });

  it("respects an explicit defaultLevel='off' and confirms with the canonical value", () => {
    const onConfirm = vi.fn();
    render(
      <SyncConsent defaultLevel={DataSyncLevel.Off} onConfirm={onConfirm} />
    );
    expect(screen.getByRole("radio", { name: OFF_OPTION })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: CONTINUE }));
    expect(onConfirm).toHaveBeenCalledWith(DataSyncLevel.Off);
  });

  it("disables the Continue button while confirming", () => {
    render(<SyncConsent confirming onConfirm={vi.fn()} />);
    const button = screen.getByRole("button", { name: CONTINUE });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });
});

describe("consent surfaces agree on where they start", () => {
  it("badges the recommended level regardless of what a host pre-selects", () => {
    const opened = render(
      <DataSyncLevelPicker
        label={SYNC_LEVEL_GROUP_LABEL}
        levels={SYNC_CONSENT_LEVELS}
        onSelect={vi.fn()}
        selected={DataSyncLevel.Off}
      />
    );
    expect(badgedOptionTitle(opened.container)).toBe(
      DATA_SYNC_LEVEL_COPY[RECOMMENDED_DATA_SYNC_LEVEL].title
    );
  });
});

function badgedOptionTitle(container: HTMLElement): string | null | undefined {
  return within(container)
    .getByText(RECOMMENDED_BADGE)
    .closest("label")
    ?.querySelector('[role="radio"]')
    ?.getAttribute("aria-label");
}

describe("DataSyncLevelPicker", () => {
  it("badges the most-permissive level, and only it", () => {
    render(
      <DataSyncLevelPicker
        label={SYNC_LEVEL_GROUP_LABEL}
        levels={SYNC_CONSENT_LEVELS}
        onSelect={vi.fn()}
        selected={DataSyncLevel.Full}
      />
    );
    const badges = screen.getAllByText(RECOMMENDED_BADGE);
    expect(badges).toHaveLength(1);
    expect(
      screen.getByRole("radio", { name: FULL_OPTION }).closest("label")
    ).toContainElement(badges[0]);
  });

  it("renders all three levels and reports the picked one", () => {
    const onSelect = vi.fn();
    render(
      <DataSyncLevelPicker
        label={SYNC_LEVEL_GROUP_LABEL}
        levels={SYNC_CONSENT_LEVELS}
        onSelect={onSelect}
        selected={DataSyncLevel.Full}
      />
    );
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    fireEvent.click(screen.getByRole("radio", { name: OFF_OPTION }));
    expect(onSelect).toHaveBeenCalledWith(DataSyncLevel.Off);
  });
});

describe("radio-group isolation between concurrent instances", () => {
  it("lets two mounted instances each hold their own selection", () => {
    render(
      <>
        <DataSyncLevelPicker
          label={SYNC_LEVEL_GROUP_LABEL}
          levels={SYNC_CONSENT_LEVELS}
          onSelect={vi.fn()}
          selected={DataSyncLevel.Metadata}
        />
        <DataSyncLevelPicker
          label={SYNC_LEVEL_GROUP_LABEL}
          levels={SYNC_CONSENT_LEVELS}
          onSelect={vi.fn()}
          selected={DataSyncLevel.Full}
        />
      </>
    );
    const metadata = screen.getAllByRole("radio", { name: METADATA_OPTION });
    const full = screen.getAllByRole("radio", { name: FULL_OPTION });
    expect(metadata[0]).toBeChecked();
    expect(full[1]).toBeChecked();
  });
});

describe("option order", () => {
  it("renders the shared display order, most-permissive first", () => {
    render(<SyncConsent onConfirm={vi.fn()} />);
    const labels = screen
      .getAllByRole("radio")
      .map((r) => r.getAttribute("aria-label"));
    expect(labels).toEqual(["Full transcripts", "Metadata only", "Off"]);
  });
});
