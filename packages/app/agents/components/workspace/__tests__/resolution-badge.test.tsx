import { NORMALIZER_CONTRACT_VERSION } from "@repo/api/src/definition-fingerprint";
import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import {
  COMPONENT_RESOLUTION_LABELS,
  ComponentResolutionDisplayState,
} from "@repo/api/src/types/component-resolution";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ResolutionBadge } from "../resolution-badge";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const SUCCESS_CLASS_RE = /text-success/;
const MUTED_CLASS_RE = /text-muted-foreground/;
const WARNING_CLASS_RE = /text-warning-foreground/;
const DANGER_CLASS_RE = /text-destructive/;

const RESOLVED =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Resolved];
const UNRESOLVED =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Unresolved];
const STALE =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.StaleDefinition];
const CONTRACT_MISMATCH =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.ContractMismatch];
const UNAVAILABLE =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Unavailable];
const MALFORMED =
  COMPONENT_RESOLUTION_LABELS[ComponentResolutionDisplayState.Malformed];

const OBSERVED_HASH = "observed-definition-hash-aaaa";
const CURRENT_HASH = "current-definition-hash-bbbb";

describe("ResolutionBadge — each display state maps to its canonical label and tone", () => {
  it("resolved → 'Resolved' with the positive (success) Chip variant", () => {
    render(<ResolutionBadge resolvedState={ComponentResolvedState.Resolved} />);
    expect(screen.getByText(RESOLVED.label)).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(SUCCESS_CLASS_RE);
  });

  it("unresolved → 'Unresolved' with the neutral (muted) Chip variant", () => {
    render(
      <ResolutionBadge resolvedState={ComponentResolvedState.Unresolved} />
    );
    expect(screen.getByText(UNRESOLVED.label)).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(MUTED_CLASS_RE);
  });

  it("inaccessible → 'Unavailable' with the danger (destructive) Chip variant", () => {
    render(
      <ResolutionBadge resolvedState={ComponentResolvedState.Inaccessible} />
    );
    expect(screen.getByText(UNAVAILABLE.label)).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(DANGER_CLASS_RE);
  });

  it("missing → 'Unavailable' with the danger (destructive) Chip variant", () => {
    render(<ResolutionBadge resolvedState={ComponentResolvedState.Missing} />);
    expect(screen.getByText(UNAVAILABLE.label)).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(DANGER_CLASS_RE);
  });

  it("stale-definition → 'Stale definition' with the warning Chip variant", () => {
    render(
      <ResolutionBadge
        currentDefinitionHash={CURRENT_HASH}
        observedDefinitionHash={OBSERVED_HASH}
        resolvedState={ComponentResolvedState.Resolved}
      />
    );
    expect(screen.getByText(STALE.label)).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(WARNING_CLASS_RE);
  });

  it("contract-mismatch → 'Contract mismatch' with the warning Chip variant", () => {
    render(
      <ResolutionBadge
        normalizerContractVersion={NORMALIZER_CONTRACT_VERSION + 1}
        resolvedState={ComponentResolvedState.Resolved}
      />
    );
    expect(screen.getByText(CONTRACT_MISMATCH.label)).toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(WARNING_CLASS_RE);
  });
});

describe("ResolutionBadge — the honest description renders in the tooltip content", () => {
  it("surfaces the resolved description through the tooltip, not just the label", () => {
    render(<ResolutionBadge resolvedState={ComponentResolvedState.Resolved} />);
    const tooltip = screen.getByTestId("tooltip-content");
    expect(tooltip).toHaveTextContent(RESOLVED.description);
  });

  it("surfaces the unavailable description (last-known-good preserved) for a missing definition", () => {
    render(<ResolutionBadge resolvedState={ComponentResolvedState.Missing} />);
    const tooltip = screen.getByTestId("tooltip-content");
    expect(tooltip).toHaveTextContent(UNAVAILABLE.description);
  });

  it("keeps the tooltip trigger keyboard-focusable so the description is reachable without a pointer", () => {
    render(<ResolutionBadge resolvedState={ComponentResolvedState.Resolved} />);
    const trigger = document.querySelector('[data-slot="tooltip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger).toHaveAttribute("tabindex", "0");
    (trigger as HTMLElement).focus();
    expect(trigger).toHaveFocus();
  });
});

describe("ResolutionBadge — never lies about an unknown or unreadable state", () => {
  it("renders 'Malformed' (NOT 'Resolved') for an unknown raw state string", () => {
    render(<ResolutionBadge resolvedState="some_future_state" />);
    expect(screen.getByText(MALFORMED.label)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
    expect(document.body.innerHTML).toMatch(DANGER_CLASS_RE);
  });

  it("renders 'Malformed' (NOT 'Resolved') for a null raw state", () => {
    render(<ResolutionBadge resolvedState={null} />);
    expect(screen.getByText(MALFORMED.label)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
  });

  it("renders 'Malformed' (NOT 'Resolved') for an undefined raw state", () => {
    render(<ResolutionBadge resolvedState={undefined} />);
    expect(screen.getByText(MALFORMED.label)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
  });

  it("keeps 'inaccessible' distinct from 'missing' at the model level while both display as 'Unavailable'", () => {
    const { unmount } = render(
      <ResolutionBadge resolvedState={ComponentResolvedState.Inaccessible} />
    );
    expect(screen.getByText(UNAVAILABLE.label)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
    unmount();

    render(<ResolutionBadge resolvedState={ComponentResolvedState.Missing} />);
    expect(screen.getByText(UNAVAILABLE.label)).toBeInTheDocument();
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
  });
});

describe("ResolutionBadge — fingerprint inputs only refine a resolved state", () => {
  it("leaves a resolved component 'Resolved' when NO fingerprint inputs are supplied (older client)", () => {
    render(<ResolutionBadge resolvedState={ComponentResolvedState.Resolved} />);
    expect(screen.getByText(RESOLVED.label)).toBeInTheDocument();
    expect(screen.queryByText(STALE.label)).not.toBeInTheDocument();
    expect(screen.queryByText(CONTRACT_MISMATCH.label)).not.toBeInTheDocument();
  });

  it("leaves a resolved component 'Resolved' when observed and current hashes MATCH", () => {
    render(
      <ResolutionBadge
        currentDefinitionHash={OBSERVED_HASH}
        observedDefinitionHash={OBSERVED_HASH}
        resolvedState={ComponentResolvedState.Resolved}
      />
    );
    expect(screen.getByText(RESOLVED.label)).toBeInTheDocument();
    expect(screen.queryByText(STALE.label)).not.toBeInTheDocument();
  });

  it("does NOT upgrade an UNRESOLVED component to stale-definition even with differing hashes", () => {
    render(
      <ResolutionBadge
        currentDefinitionHash={CURRENT_HASH}
        observedDefinitionHash={OBSERVED_HASH}
        resolvedState={ComponentResolvedState.Unresolved}
      />
    );
    expect(screen.getByText(UNRESOLVED.label)).toBeInTheDocument();
    expect(screen.queryByText(STALE.label)).not.toBeInTheDocument();
  });

  it("prefers contract-mismatch over stale-definition when both signals are present", () => {
    render(
      <ResolutionBadge
        currentDefinitionHash={CURRENT_HASH}
        normalizerContractVersion={NORMALIZER_CONTRACT_VERSION + 1}
        observedDefinitionHash={OBSERVED_HASH}
        resolvedState={ComponentResolvedState.Resolved}
      />
    );
    expect(screen.getByText(CONTRACT_MISMATCH.label)).toBeInTheDocument();
    expect(screen.queryByText(STALE.label)).not.toBeInTheDocument();
  });
});

describe("ResolutionBadge — distinct visible label per state (no collapse)", () => {
  it("resolved and unavailable render distinct labels", () => {
    const { unmount } = render(
      <ResolutionBadge resolvedState={ComponentResolvedState.Resolved} />
    );
    expect(screen.getByText(RESOLVED.label)).toBeInTheDocument();
    unmount();

    render(<ResolutionBadge resolvedState={ComponentResolvedState.Missing} />);
    expect(screen.queryByText(RESOLVED.label)).not.toBeInTheDocument();
    expect(screen.getByText(UNAVAILABLE.label)).toBeInTheDocument();
  });

  it("stale-definition and contract-mismatch render distinct labels despite sharing the warning tone", () => {
    const { unmount } = render(
      <ResolutionBadge
        currentDefinitionHash={CURRENT_HASH}
        observedDefinitionHash={OBSERVED_HASH}
        resolvedState={ComponentResolvedState.Resolved}
      />
    );
    expect(screen.getByText(STALE.label)).toBeInTheDocument();
    unmount();

    render(
      <ResolutionBadge
        normalizerContractVersion={NORMALIZER_CONTRACT_VERSION + 1}
        resolvedState={ComponentResolvedState.Resolved}
      />
    );
    expect(screen.queryByText(STALE.label)).not.toBeInTheDocument();
    expect(screen.getByText(CONTRACT_MISMATCH.label)).toBeInTheDocument();
  });
});
