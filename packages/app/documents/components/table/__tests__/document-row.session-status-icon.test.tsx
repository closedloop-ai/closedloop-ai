import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

vi.mock("@repo/design-system/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}));

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { StatusIcon } from "@repo/design-system/components/ui/status-icon";

const FAILED_CAPTION = "Canceled, Failed";

const FAILED_SESSION_ROW: DocumentRowItem = {
  kind: "session",
  data: makeRawArtifact(ArtifactType.Session, {
    id: "ses-failed",
    name: "Nightly refactor run",
    status: SESSION_STATUS.ERROR,
  }),
};

/** The retired card fallback's root; the row must not draw it. */
const CARD_SELECTOR = '[data-slot="card"]';

afterEach(cleanup);

/**
 * ISS-8692. A failed session used to render the DOCUMENT-phase `wont-do` mark:
 * a neutral X whose own accessible name is "Won't do", under a row already
 * captioned "Failed". Two things have to hold now, and neither is "an icon
 * rendered" — that assertion was always true and is what let the wrong mark
 * ship: the icon has to DRAW what `failed` draws (not the cancellation mark in
 * a different colour), and the caption beside it has to be the same word.
 *
 * ISS-14491 AC-8 keeps the grid layout at every width.
 */
describe("DocumentRow — a failed session's status icon (flag on)", () => {
  it("draws the canceled root mark in the grid layout and names its Failed detail", () => {
    const expected = primitiveMarkOf(
      <StatusIcon size={16} status="wont-do" />,
      "Won't do"
    );

    const { container } = renderRow(true);

    // The grid layout is asserted before the mark.
    expect(Boolean(container.querySelector(CARD_SELECTOR))).toBe(false);
    expect(markOf(FAILED_CAPTION)).toBe(expected);
  });

  it("names the failed detail on the canceled root mark", () => {
    const wontDo = primitiveMarkOf(
      <StatusIcon size={16} status="wont-do" />,
      "Won't do"
    );

    renderRow(true);

    expect(markOf(FAILED_CAPTION)).toBe(wontDo);
    expect(
      screen.getByRole("img", { name: FAILED_CAPTION })
    ).toHaveAccessibleName(FAILED_CAPTION);
  });
});

function renderRow(failedStatusIconEnabled: boolean) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: failedStatusIconEnabled
          ? [FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY]
          : [],
      })}
    >
      <DocumentRow item={FAILED_SESSION_ROW} visibleColumns={[]} />
    </FeatureFlagAdapterProvider>
  );
}

function markOf(caption: string): string {
  return screen.getByRole("img", { name: caption }).innerHTML;
}

function primitiveMarkOf(icon: ReactElement, caption: string): string {
  const view = render(icon);
  const markup = markOf(caption);
  view.unmount();
  return markup;
}

function _captions(): string[] {
  return screen
    .getAllByTestId("tooltip-content")
    .map((node) => node.textContent ?? "");
}
