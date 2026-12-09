import { ARTIFACT_STATUS_LABEL_HONESTY_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import {
  SESSION_STATUS_SYNC_BADGE_TEST_ID,
  SessionSyncPresentation,
} from "@repo/app/agents/lib/session-sync-presentation";
import { getTranscriptDispositionLabel } from "@repo/app/agents/lib/session-sync-status";
import { AGENT_STATUS } from "@repo/app/agents/lib/session-types";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  AgentStatusBadge,
  HarnessBadge,
  SessionStatusBadge,
} from "../session-status-badges";

const DANGER_CLASS_RE = /text-destructive/;
const SUCCESS_CLASS_RE = /text-success/;
const MUTED_CLASS_RE = /text-muted-foreground/;
const ACCENT_CLASS_RE = /text-primary/;
const INFO_CLASS_RE = /text-info/;
const WARNING_CLASS_RE = /text-warning/;
const SYNCING_ARIA_LABEL_RE = /syncing\.$/i;
const SYNCING_LABEL_LEADS_RE = /^Active,/;
const PULSE_RING_CLASS_RE = /motion-safe:animate-status-pulse-ring/;
const DOT_PULSE_CLASS_RE = /\banimate-status-pulse(?!-ring)/;
const REDUCED_MOTION_MARK_RE = /motion-reduce:ring-2/;
const FOCUS_OUTLINE_RE = /focus-visible:outline-offset-2/;
const HOST_PULSE_RING_CLASS_RE =
  /motion-safe:\[&_\[data-slot=badge\]\]:animate-status-pulse-ring/;
const HOST_REDUCED_MOTION_MARK_RE =
  /motion-reduce:\[&_\[data-slot=badge\]\]:ring-2/;
const POINTER_FOCUS_SUPPRESSION_RE = /data-pointer-focus:outline-none/;
const SYNCING_TOOLTIP_RE = /its transcript is still uploading/i;
const UNKNOWN_STATUS_EXPLANATION_RE =
  /does not recognize this artifact's status/i;
const UNIVERSAL_SYNCING_ACCESSIBLE_NAME_RE = /^Running, syncing\.$/i;
const UNIVERSAL_RUNNING_LABEL_RE = /In progress.*Running/;
const TONE_BADGE_SELECTOR = '[class~="h-6"][class~="rounded-full"]';
const DEFAULT_TONE_CLASS_RE = /border-input-border/;
const FOREGROUND_TEXT_CLASS_RE = /text-foreground/;

function renderSession(status: string) {
  render(<SessionStatusBadge status={status} />);
}

function renderAgent(status: string) {
  render(<AgentStatusBadge status={status} />);
}

function renderHarness(harness?: string | null) {
  render(<HarnessBadge harness={harness as never} />);
}

function focusWithOrigin(element: HTMLElement, origin: "keyboard" | "pointer") {
  const matches = HTMLElement.prototype.matches;
  const spy = vi
    .spyOn(HTMLElement.prototype, "matches")
    .mockImplementation(function (this: HTMLElement, selector: string) {
      if (selector === ":focus-visible") {
        return origin === "keyboard";
      }
      return matches.call(this, selector);
    });
  try {
    act(() => element.focus());
  } finally {
    spy.mockRestore();
  }
}

function renderUniversalSession(
  status: string,
  options: Readonly<{
    honesty?: boolean;
    syncPresentation?: SessionSyncPresentation;
  }> = {}
) {
  const enabledFlags: string[] = [];
  if (options.honesty) {
    enabledFlags.push(ARTIFACT_STATUS_LABEL_HONESTY_FEATURE_FLAG_KEY);
  }
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <TooltipProvider>
        <SessionStatusBadge
          artifactId="session-1"
          status={status}
          syncPresentation={options.syncPresentation}
        />
      </TooltipProvider>
    </FeatureFlagAdapterProvider>
  );
}

describe("SessionStatusBadge — known statuses map to the correct label and tone", () => {
  it("active → canonical label with success tone and pulse animation", () => {
    renderSession(SESSION_STATUS.ACTIVE);
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html).toMatch(SUCCESS_CLASS_RE);
    expect(html).toContain("animate-");
  });

  it("ISS-10364: a legacy 'waiting' status folds to the ACTIVE badge, not its own pill", () => {
    renderSession("waiting");
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html).toMatch(SUCCESS_CLASS_RE);
    expect(html).toContain("animate-");
  });

  it("inactive → canonical label with muted tone and no pulse", () => {
    renderSession(SESSION_STATUS.INACTIVE);
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE])
    ).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html).toMatch(MUTED_CLASS_RE);
    expect(html).not.toContain("animate-");
  });

  it("error → canonical 'Failed' label with danger tone and no pulse", () => {
    renderSession(SESSION_STATUS.ERROR);
    const html = document.body.innerHTML;
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ERROR])
    ).toBeInTheDocument();
    expect(html).toMatch(DANGER_CLASS_RE);
    expect(html).not.toContain("animate-");
  });
});

describe("SessionStatusBadge — safe fallback for unknown / unmapped statuses", () => {
  it("folds an unmapped status string to the ACTIVE badge (no red, no raw string, not terminal)", () => {
    renderSession("unknown_future_status");
    const html = document.body.innerHTML;
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).toBeInTheDocument();
    expect(screen.queryByText("unknown future status")).not.toBeInTheDocument();
    expect(html).toMatch(SUCCESS_CLASS_RE);
    expect(html).not.toMatch(DANGER_CLASS_RE);
  });

  it("no longer treats 'failed' as an alias — the SESSION badge reads it as skew", () => {
    renderSession("failed");
    expect(
      screen.queryByText(SESSION_STATUS_LABELS[SESSION_STATUS.ERROR])
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).toBeInTheDocument();
  });
});

describe("SessionStatusBadge — universal artifact status adoption", () => {
  it("uses the champion's session vocabulary when the rollout gate is enabled", () => {
    renderUniversalSession(SESSION_STATUS.ACTIVE);

    expect(screen.getByText(UNIVERSAL_RUNNING_LABEL_RE)).toBeInTheDocument();
    expect(
      screen.queryByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).not.toBeInTheDocument();
  });

  it("reads an unrecognized session status as Active", () => {
    renderUniversalSession("future_session_status", { honesty: true });

    expect(screen.getByText(UNIVERSAL_RUNNING_LABEL_RE)).toBeInTheDocument();
    expect(
      screen.queryByTitle(UNKNOWN_STATUS_EXPLANATION_RE)
    ).not.toBeInTheDocument();
  });

  it("preserves the sync mark around one canonical lifecycle badge", () => {
    const { container } = renderUniversalSession(SESSION_STATUS.ACTIVE, {
      syncPresentation: SessionSyncPresentation.Syncing,
    });

    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge).toHaveAccessibleName(UNIVERSAL_SYNCING_ACCESSIBLE_NAME_RE);
    expect(screen.getByText(UNIVERSAL_RUNNING_LABEL_RE)).toBeInTheDocument();
    expect(container.querySelectorAll('[data-slot="badge"]')).toHaveLength(1);
    expect(badge.className).toMatch(HOST_PULSE_RING_CLASS_RE);
  });

  it("paints the sync ring on the pill, not on the button that wraps it (ISS-12548)", () => {
    const { container } = renderUniversalSession(SESSION_STATUS.ACTIVE, {
      syncPresentation: SessionSyncPresentation.Syncing,
    });

    const host = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    const hostClasses = host.className.split(" ");
    expect(hostClasses).not.toContain("motion-safe:animate-status-pulse-ring");
    expect(hostClasses).not.toContain("motion-reduce:ring-2");
    expect(host.className).toMatch(HOST_PULSE_RING_CLASS_RE);
    expect(host.className).toMatch(HOST_REDUCED_MOTION_MARK_RE);
    expect(host.className).toMatch(FOCUS_OUTLINE_RE);
    expect(host.firstElementChild).toHaveClass("flex");
    expect(
      host.querySelector('[data-slot="badge"]')?.closest("[aria-hidden]")
    ).toBe(host.firstElementChild);
    expect(container.querySelectorAll('[data-slot="badge"]')).toHaveLength(1);
  });

  it("draws no focus outline for a pill focused by a click (ISS-12548)", () => {
    renderUniversalSession(SESSION_STATUS.ACTIVE, {
      syncPresentation: SessionSyncPresentation.Syncing,
    });
    const host = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);

    focusWithOrigin(host, "pointer");
    expect(host).toHaveAttribute("data-pointer-focus");
    expect(host.className).toMatch(POINTER_FOCUS_SUPPRESSION_RE);

    act(() => host.blur());
    expect(host).not.toHaveAttribute("data-pointer-focus");

    focusWithOrigin(host, "keyboard");
    expect(host).not.toHaveAttribute("data-pointer-focus");
  });
});

describe("AgentStatusBadge — known statuses map to the correct label and tone", () => {
  it("working → 'Working' with success tone and pulse animation", () => {
    renderAgent(AGENT_STATUS.WORKING);
    expect(screen.getByText("Working")).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html).toMatch(SUCCESS_CLASS_RE);
    expect(html).toContain("animate-");
  });

  it("waiting → 'Waiting' with accent tone and pulse animation", () => {
    renderAgent(AGENT_STATUS.WAITING);
    expect(screen.getByText("Waiting")).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html).toMatch(ACCENT_CLASS_RE);
    expect(html).toContain("animate-");
  });

  it("completed → 'Completed' with muted tone and no pulse", () => {
    renderAgent(AGENT_STATUS.COMPLETED);
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(MUTED_CLASS_RE);
  });

  it("error → 'Error' with danger tone", () => {
    renderAgent(AGENT_STATUS.ERROR);
    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(DANGER_CLASS_RE);
  });

  it("idle → 'Idle' with default tone (no semantic color emphasis)", () => {
    renderAgent(AGENT_STATUS.IDLE);
    expect(screen.getByText("Idle")).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html).toMatch(DEFAULT_TONE_CLASS_RE);
    expect(html).toMatch(FOREGROUND_TEXT_CLASS_RE);
    expect(html).not.toMatch(SUCCESS_CLASS_RE);
    expect(html).not.toMatch(DANGER_CLASS_RE);
    expect(html).not.toMatch(WARNING_CLASS_RE);
    expect(html).not.toMatch(ACCENT_CLASS_RE);
    expect(html).not.toMatch(INFO_CLASS_RE);
  });
});

describe("AgentStatusBadge — safe fallback for unknown statuses", () => {
  it("renders a safe danger-toned fallback for an unmapped agent status", () => {
    renderAgent("planning");
    expect(screen.getByText("planning")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(DANGER_CLASS_RE);
  });

  it("renders `failed` through that fallback, lowercase, after ISS-5592", () => {
    renderAgent("failed");
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(DANGER_CLASS_RE);
  });
});

describe("HarnessBadge — known harnesses map to the correct label and tone", () => {
  it("claude → 'Claude' with accent tone", () => {
    renderHarness("claude");
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(ACCENT_CLASS_RE);
  });

  it("codex → 'Codex' with info tone", () => {
    renderHarness("codex");
    expect(screen.getByText("Codex")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(INFO_CLASS_RE);
  });

  it("cursor → 'Cursor' with warning tone", () => {
    renderHarness("cursor");
    expect(screen.getByText("Cursor")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(WARNING_CLASS_RE);
  });

  it("copilot → 'Copilot' with success tone", () => {
    renderHarness("copilot");
    expect(screen.getByText("Copilot")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(SUCCESS_CLASS_RE);
  });

  it("opencode → 'OpenCode' with muted tone (T8: not danger — a harness is not an error)", () => {
    renderHarness("opencode");
    expect(screen.getByText("OpenCode")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(MUTED_CLASS_RE);
  });

  it("harness lookup is case-insensitive (uppercase 'Claude' resolves to the same config)", () => {
    renderHarness("Claude");
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(ACCENT_CLASS_RE);
  });
});

describe("HarnessBadge — safe fallback for unknown / absent harness", () => {
  it("falls back to 'Claude' with accent tone when harness is null", () => {
    renderHarness(null);
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(ACCENT_CLASS_RE);
  });

  it("falls back to 'Claude' with accent tone when harness is undefined", () => {
    renderHarness(undefined);
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(ACCENT_CLASS_RE);
  });

  it("renders the raw harness name with accent tone for an unknown harness string", () => {
    renderHarness("jetbrains");
    expect(screen.getByText("jetbrains")).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(ACCENT_CLASS_RE);
  });
});

describe("SessionStatusBadge — distinct visible state per lifecycle stage", () => {
  it("active and inactive render distinct labels", () => {
    const { unmount } = render(
      <SessionStatusBadge status={SESSION_STATUS.ACTIVE} />
    );
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).toBeInTheDocument();
    unmount();

    render(<SessionStatusBadge status={SESSION_STATUS.INACTIVE} />);
    expect(
      screen.queryByText(SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE])
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE])
    ).toBeInTheDocument();
  });

  it("error (Failed) and inactive render distinct labels", () => {
    const { unmount } = render(
      <SessionStatusBadge status={SESSION_STATUS.ERROR} />
    );
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.ERROR])
    ).toBeInTheDocument();
    unmount();

    render(<SessionStatusBadge status={SESSION_STATUS.INACTIVE} />);
    expect(
      screen.queryByText(SESSION_STATUS_LABELS[SESSION_STATUS.ERROR])
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE])
    ).toBeInTheDocument();
  });

  it("a live status (active) has pulse animation; a terminal status (inactive) does not", () => {
    const { unmount } = render(
      <SessionStatusBadge status={SESSION_STATUS.ACTIVE} />
    );
    expect(document.body.innerHTML).toContain("animate-");
    unmount();

    render(<SessionStatusBadge status={SESSION_STATUS.INACTIVE} />);
    expect(document.body.innerHTML).not.toContain("animate-");
  });
});

describe("SessionStatusBadge — ISS-5279 sync presentation", () => {
  const ACTIVE_LABEL = SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE];
  const SYNCING_DISPOSITION_LABEL =
    getTranscriptDispositionLabel(TranscriptDisposition.Syncing) ?? "Syncing";

  function renderSyncing() {
    return render(
      <TooltipProvider>
        <SessionStatusBadge
          status={SESSION_STATUS.ACTIVE}
          syncPresentation={SessionSyncPresentation.Syncing}
        />
      </TooltipProvider>
    );
  }

  it("renders exactly ONE pill, still carrying the lifecycle label", () => {
    const { container } = renderSyncing();

    expect(container.querySelectorAll(TONE_BADGE_SELECTOR)).toHaveLength(1);
    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge).toHaveTextContent(ACTIVE_LABEL);
    expect(badge.className).toMatch(SUCCESS_CLASS_RE);
    expect(
      screen.queryByText(SYNCING_DISPOSITION_LABEL)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("session-liveness-dot")
    ).not.toBeInTheDocument();
  });

  it("pulses a RING around the pill, behind the reduced-motion guard, and never the pill's own opacity", () => {
    const { container } = renderSyncing();

    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge.className).toMatch(PULSE_RING_CLASS_RE);
    expect(
      container.querySelectorAll('[class*="animate-status-pulse-ring"]')
    ).toHaveLength(1);
    expect(badge.className).not.toMatch(DOT_PULSE_CLASS_RE);
    expect(
      container.querySelectorAll('[class*="animate-status-pulse"]')
    ).toHaveLength(1);
  });

  it("gives a marked pill a focus indicator that is not just its mark in another colour", () => {
    renderSyncing();

    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge.className).toMatch(FOCUS_OUTLINE_RE);
  });

  it("keeps the mark VISIBLE when the viewer has asked for less motion", () => {
    renderSyncing();

    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge.className).toMatch(REDUCED_MOTION_MARK_RE);
    expect(badge.getAttribute("aria-label")).toMatch(SYNCING_ARIA_LABEL_RE);
  });

  it("carries the syncing fact in its accessible name, so the meaning is never animation-only", () => {
    renderSyncing();

    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge.getAttribute("aria-label")).toMatch(SYNCING_ARIA_LABEL_RE);
    expect(badge.getAttribute("aria-label")).toMatch(SYNCING_LABEL_LEADS_RE);
  });

  it("draws no focus outline for a pill focused by a click (ISS-12548)", () => {
    renderSyncing();
    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);

    focusWithOrigin(badge, "pointer");
    expect(badge).toHaveAttribute("data-pointer-focus");
    expect(badge.className).toMatch(POINTER_FOCUS_SUPPRESSION_RE);

    act(() => badge.blur());
    focusWithOrigin(badge, "keyboard");
    expect(badge).not.toHaveAttribute("data-pointer-focus");
    expect(badge.className).toMatch(FOCUS_OUTLINE_RE);
  });

  it("opens the explanation on KEYBOARD FOCUS, not hover alone", async () => {
    const user = userEvent.setup();
    renderSyncing();

    const badge = screen.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID);
    expect(badge).toHaveAttribute("tabindex", "0");

    await user.tab();
    expect(badge).toHaveFocus();
    expect(await screen.findAllByText(SYNCING_TOOLTIP_RE)).not.toHaveLength(0);
  });

  it("a row whose transcript stopped without finishing gets the ORDINARY pill, with the verdict left to the Name cell", () => {
    const { container } = render(
      <TooltipProvider>
        <SessionStatusBadge
          status={SESSION_STATUS.ACTIVE}
          syncPresentation={undefined}
        />
      </TooltipProvider>
    );

    expect(container.querySelectorAll(TONE_BADGE_SELECTOR)).toHaveLength(1);
    const badge = screen.getByText(ACTIVE_LABEL).closest(TONE_BADGE_SELECTOR);
    expect(
      screen.queryByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID)
    ).not.toBeInTheDocument();
    expect(badge?.className).not.toMatch(PULSE_RING_CLASS_RE);
    expect(badge?.innerHTML).not.toContain("bg-warning");
    expect(badge?.getAttribute("aria-label")).toBeNull();
  });

  it("a finished (or absent) sync state leaves the pill exactly as it was before the flag", () => {
    render(<SessionStatusBadge status={SESSION_STATUS.ACTIVE} />);

    const badge = screen.getByText(ACTIVE_LABEL).closest(TONE_BADGE_SELECTOR);
    expect(badge).not.toBeNull();
    expect(badge?.getAttribute("data-session-sync-state")).toBeNull();
    expect(badge?.getAttribute("tabindex")).toBeNull();
    expect(badge?.className).not.toMatch(PULSE_RING_CLASS_RE);
  });
});
