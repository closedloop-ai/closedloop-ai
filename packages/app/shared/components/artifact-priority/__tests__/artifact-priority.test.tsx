import { Priority } from "@repo/api/src/types/common";
import { ArtifactPriority } from "@repo/app/shared/components/artifact-priority/artifact-priority";
import {
  ARTIFACT_PRIORITY_VARIANT_SPEC,
  allowsArtifactPriorityUnset,
  showsArtifactPriorityLabel,
} from "@repo/app/shared/components/artifact-priority/artifact-priority-contract";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPriorityState,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { comparePriorityByRank } from "@repo/design-system/lib/priority-order";
import { cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  cleanup();
});

const LABEL = {
  HIGH: "High",
  LOW: "Low",
  MEDIUM: "Medium",
  NONE: "No priority",
  UNKNOWN: "Unknown priority",
  URGENT: "Urgent",
} as const;

const EXPECTED_RANK_ORDER = [
  LABEL.URGENT,
  LABEL.HIGH,
  LABEL.MEDIUM,
  LABEL.LOW,
  `—${LABEL.NONE}`,
];

const SKEWED_MEMBER = "BLOCKER";

const ERROR_LABEL = "Could not load";
const LOADING_LABEL = "Loading priority";
const LOADING_MARK = '[data-cell-value-state="loading"]';
const ERROR_MARK = '[data-cell-value-state="error"]';
const CHAMPION = '[data-slot="artifact-priority"]';

function gated(children: ReactElement) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

function markText(element: ReactElement): string {
  const { container, unmount } = render(element);
  const mark = container.querySelector('[data-slot="artifact-priority"]');
  const text = mark?.textContent ?? "";
  unmount();
  return text;
}

function visibleLabel(element: ReactElement): string | null {
  const { container, unmount } = render(element);
  const label = container.querySelector(
    '[data-slot="artifact-priority"] > span:not(.sr-only):not([data-priority-glyph])'
  );
  const text = label?.textContent ?? null;
  unmount();
  return text;
}

function srOnlyLabel(element: ReactElement): string | null {
  const { container, unmount } = render(element);
  const text =
    container.querySelector('[data-slot="artifact-priority"] .sr-only')
      ?.textContent ?? null;
  unmount();
  return text;
}

function hasGlyph(element: ReactElement): boolean {
  const { container, unmount } = render(element);
  const glyph = container.querySelector("[data-priority-glyph]") !== null;
  unmount();
  return glyph;
}

describe("ArtifactPriority — one mark, nine variants", () => {
  it("renders every approved variant through the champion", () => {
    for (const variant of Object.values(ArtifactPriorityVariant)) {
      const { container, unmount } = render(
        <ArtifactPriority priority={Priority.High} variant={variant} />
      );
      const mark = container.querySelector('[data-slot="artifact-priority"]');
      expect(mark, `variant ${variant} rendered no mark`).not.toBeNull();
      expect(mark?.getAttribute("data-variant")).toBe(variant);
      unmount();
    }
  });

  it("shows the glyph exactly where the variant spec says", () => {
    for (const variant of Object.values(ArtifactPriorityVariant)) {
      expect(
        hasGlyph(
          <ArtifactPriority priority={Priority.High} variant={variant} />
        ),
        `variant ${variant} disagreed with its spec about the glyph`
      ).toBe(ARTIFACT_PRIORITY_VARIANT_SPEC[variant].glyph);
    }
  });

  it("names every member, and unset, with one vocabulary", () => {
    expect(
      markText(
        <ArtifactPriority
          priority={Priority.Urgent}
          variant={ArtifactPriorityVariant.Label}
        />
      )
    ).toContain(LABEL.URGENT);
    expect(
      markText(
        <ArtifactPriority
          priority={Priority.Low}
          variant={ArtifactPriorityVariant.Label}
        />
      )
    ).toContain(LABEL.LOW);
    expect(
      markText(
        <ArtifactPriority
          priority={null}
          variant={ArtifactPriorityVariant.Label}
        />
      )
    ).toContain("—");
  });

  it("orders the vocabulary by semantic rank, most urgent first and unset last", () => {
    const scrambled: (string | null)[] = [
      Priority.Low,
      null,
      Priority.Urgent,
      Priority.Medium,
      Priority.High,
    ];
    const rendered = [...scrambled]
      .sort(comparePriorityByRank)
      .map((priority) =>
        markText(
          <ArtifactPriority
            priority={priority}
            variant={ArtifactPriorityVariant.BoardCard}
          />
        )
      );
    expect(rendered).toEqual(EXPECTED_RANK_ORDER);
  });

  it("paints the absent value's word only where the variant always paints one", () => {
    expect(
      markText(
        <ArtifactPriority
          priority={null}
          variant={ArtifactPriorityVariant.DetailField}
        />
      )
    ).toBe(`—${LABEL.NONE}`);
    expect(
      markText(
        <ArtifactPriority
          priority={null}
          variant={ArtifactPriorityVariant.Label}
        />
      )
    ).toBe("—");
    expect(
      visibleLabel(
        <ArtifactPriority
          priority={null}
          variant={ArtifactPriorityVariant.IconOnly}
        />
      )
    ).toBe("—");
  });

  it("mutes the label in a grid column and never in a detail field", () => {
    const cellLabel = render(
      <ArtifactPriority
        priority={Priority.High}
        variant={ArtifactPriorityVariant.Label}
      />
    );
    expect(
      cellLabel.container.querySelector(`${CHAMPION} > span.truncate`)
        ?.className
    ).toContain("text-muted-foreground");
    cellLabel.unmount();

    const detailLabel = render(
      <ArtifactPriority
        priority={Priority.High}
        variant={ArtifactPriorityVariant.DetailField}
      />
    );
    expect(
      detailLabel.container.querySelector(`${CHAMPION} > span.truncate`)
        ?.className
    ).not.toContain("text-muted-foreground");
    detailLabel.unmount();
  });

  it("reads a skewed member as unknown, never as none", () => {
    const text = markText(
      <ArtifactPriority
        priority={SKEWED_MEMBER}
        variant={ArtifactPriorityVariant.Label}
      />
    );
    expect(text).toContain(LABEL.UNKNOWN);
    expect(text).not.toContain(LABEL.NONE);
  });

  it("names the value on an icon-only variant, which paints no word", () => {
    const { container } = render(
      <ArtifactPriority
        priority={SKEWED_MEMBER}
        variant={ArtifactPriorityVariant.IconOnly}
      />
    );
    const mark = container.querySelector('[data-slot="artifact-priority"]');
    expect(mark?.querySelector(".sr-only")?.textContent).toBe(LABEL.UNKNOWN);
    const known = render(
      <ArtifactPriority
        priority={Priority.High}
        variant={ArtifactPriorityVariant.IconOnly}
      />
    );
    expect(
      known.container
        .querySelector('[data-slot="artifact-priority"]')
        ?.querySelector(".sr-only")?.textContent
    ).toBe(LABEL.HIGH);
  });

  it("drops the redundant default label only on the compact cell", () => {
    expect(
      visibleLabel(
        <ArtifactPriority
          priority={Priority.Medium}
          variant={ArtifactPriorityVariant.CompactCell}
        />
      )
    ).toBeNull();
    expect(
      visibleLabel(
        <ArtifactPriority
          priority={Priority.High}
          variant={ArtifactPriorityVariant.CompactCell}
        />
      )
    ).toBe(LABEL.HIGH);
    expect(
      visibleLabel(
        <ArtifactPriority
          priority={Priority.Medium}
          variant={ArtifactPriorityVariant.Label}
        />
      )
    ).toBe(LABEL.MEDIUM);
    expect(
      srOnlyLabel(
        <ArtifactPriority
          priority={Priority.Medium}
          variant={ArtifactPriorityVariant.CompactCell}
        />
      )
    ).toBe(LABEL.MEDIUM);
  });

  it("never suppresses a skewed member as if it were the quiet default", () => {
    expect(
      showsArtifactPriorityLabel(
        ArtifactPriorityVariant.CompactCell,
        SKEWED_MEMBER
      )
    ).toBe(true);
    expect(
      showsArtifactPriorityLabel(
        ArtifactPriorityVariant.CompactCell,
        Priority.Medium
      )
    ).toBe(false);
  });
});

const STATE_CASE: Readonly<
  Record<ArtifactPriorityState, () => ReactElement | null>
> = {
  [ArtifactPriorityState.Loading]: () => (
    <ArtifactPriority
      loadingLabel="Loading priority"
      priority={Priority.High}
      state="loading"
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.None]: () => (
    <ArtifactPriority priority={null} variant={ArtifactPriorityVariant.Label} />
  ),
  [ArtifactPriorityState.Unknown]: () => (
    <ArtifactPriority
      priority={SKEWED_MEMBER}
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.Error]: () => (
    <ArtifactPriority
      errorLabel="Could not load"
      priority={Priority.High}
      state="error"
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.Disabled]: () => (
    <ArtifactPriority
      disabled
      priority={Priority.High}
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.ReadOnly]: () => (
    <ArtifactPriority
      priority={Priority.High}
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.Selected]: () => (
    <ArtifactPriority
      priority={Priority.High}
      selected
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.FocusVisible]: () => (
    <ArtifactPriority
      focusVisible
      priority={Priority.High}
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.Hover]: () => null,
  [ArtifactPriorityState.Editing]: () => (
    <ArtifactPriority
      editing
      priority={Priority.High}
      variant={ArtifactPriorityVariant.Label}
    />
  ),
  [ArtifactPriorityState.MutationActivity]: () => (
    <ArtifactPriority
      mutationActivity
      priority={Priority.High}
      variant={ArtifactPriorityVariant.Label}
    />
  ),
};

describe("ArtifactPriority — the approved states", () => {
  it("renders a mark for every state a prop or a value can produce", () => {
    for (const state of Object.values(ArtifactPriorityState)) {
      const element = STATE_CASE[state]();
      if (!element) {
        continue;
      }
      const { container, unmount } = render(element);
      expect(
        container.querySelector('[data-slot="artifact-priority"]'),
        `state ${state} rendered no mark`
      ).not.toBeNull();
      unmount();
    }
  });

  it("reports loading as loading, and never as the value", () => {
    const { container } = render(
      STATE_CASE[ArtifactPriorityState.Loading]() ?? <span />
    );
    const mark = container.querySelector(CHAMPION);
    expect(mark?.textContent ?? "").not.toContain(LABEL.HIGH);
    const loading = mark?.querySelector(LOADING_MARK);
    expect(loading).not.toBeNull();
    expect(loading?.textContent).toContain(LOADING_LABEL);
  });

  it("reports an error as an error, and never as the value", () => {
    const { container } = render(
      STATE_CASE[ArtifactPriorityState.Error]() ?? <span />
    );
    const mark = container.querySelector(CHAMPION);
    const error = mark?.querySelector(ERROR_MARK);
    expect(error).not.toBeNull();
    expect(error?.getAttribute("aria-label")).toBe(ERROR_LABEL);
    expect(mark?.textContent ?? "").not.toContain(LABEL.HIGH);
  });

  it("lets loading and error outrank an UNSET value, not only a set one", () => {
    for (const state of ["loading", "error"] as const) {
      const { container, unmount } = render(
        <ArtifactPriority
          errorLabel={ERROR_LABEL}
          loadingLabel={LOADING_LABEL}
          priority={null}
          state={state}
          variant={ArtifactPriorityVariant.Label}
        />
      );
      const mark = container.querySelector(CHAMPION);
      expect(
        mark?.querySelector('[data-slot="grid-empty-value"]'),
        `${state} painted the empty mark over its own state`
      ).toBeNull();
      unmount();
    }
    const { container } = render(
      <ArtifactPriority
        priority={null}
        variant={ArtifactPriorityVariant.Label}
      />
    );
    expect(
      container.querySelector('[data-slot="grid-empty-value"]')
    ).not.toBeNull();
  });

  it("forwards the design system's disabled, selected and focus-visible marks", () => {
    const cases = [
      [ArtifactPriorityState.Disabled, "data-cell-disabled"],
      [ArtifactPriorityState.Selected, "data-cell-selected"],
      [ArtifactPriorityState.FocusVisible, "data-cell-focus-visible"],
    ] as const;
    for (const [state, attribute] of cases) {
      const { container, unmount } = render(STATE_CASE[state]() ?? <span />);
      expect(
        container.querySelector(CHAMPION)?.getAttribute(attribute),
        `${state} dropped ${attribute}`
      ).toBe("true");
      unmount();
    }
    const { container } = render(
      STATE_CASE[ArtifactPriorityState.ReadOnly]() ?? <span />
    );
    const idle = container.querySelector(CHAMPION);
    for (const [, attribute] of cases) {
      expect(idle?.getAttribute(attribute)).toBeNull();
    }
  });

  it("announces a write in flight, behind the gate", () => {
    const { container } = render(
      gated(STATE_CASE[ArtifactPriorityState.MutationActivity]() ?? <span />)
    );
    expect(container.querySelector(CHAMPION)?.getAttribute("aria-busy")).toBe(
      "true"
    );
    const settled = render(
      gated(
        <ArtifactPriority
          priority={Priority.High}
          variant={ArtifactPriorityVariant.Label}
        />
      )
    );
    expect(
      settled.container.querySelector(CHAMPION)?.getAttribute("aria-busy")
    ).toBeNull();
  });

  it("marks the mark as being edited over, and not otherwise", () => {
    const editing = render(
      gated(STATE_CASE[ArtifactPriorityState.Editing]() ?? <span />)
    );
    expect(
      editing.container.querySelector(CHAMPION)?.getAttribute("data-editing")
    ).toBe("true");
    const idle = render(
      gated(STATE_CASE[ArtifactPriorityState.ReadOnly]() ?? <span />)
    );
    expect(
      idle.container.querySelector(CHAMPION)?.getAttribute("data-editing")
    ).toBeNull();
  });
});

const EXPECTED_UNSET_AFFORDANCE: Readonly<
  Record<ArtifactPrioritySurface, boolean>
> = {
  [ArtifactPrioritySurface.Artifact]: true,
  [ArtifactPrioritySurface.Project]: true,
  [ArtifactPrioritySurface.Branch]: true,
  [ArtifactPrioritySurface.Session]: true,
};

describe("artifact priority unset capability", () => {
  it("answers each shipped surface the way that surface declares", () => {
    for (const surface of Object.values(ArtifactPrioritySurface)) {
      expect(
        allowsArtifactPriorityUnset(ARTIFACT_PRIORITY_SUPPORT[surface]),
        `surface ${surface}`
      ).toBe(EXPECTED_UNSET_AFFORDANCE[surface]);
    }
  });

  it("refuses the clear on either half of a surface's declaration", () => {
    expect(
      allowsArtifactPriorityUnset({
        adapter: "test",
        allowsUnset: true,
        supported: true,
      })
    ).toBe(true);
    expect(
      allowsArtifactPriorityUnset({
        adapter: "test",
        allowsUnset: false,
        supported: true,
      })
    ).toBe(false);
    expect(
      allowsArtifactPriorityUnset({
        adapter: "test",
        reason: "carries no priority",
        supported: false,
      })
    ).toBe(false);
  });
});
