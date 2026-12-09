import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { DocumentStatusIcon } from "../document-status-icon";
import { IssueStatusIcon } from "../issue-status-icon";

const UNKNOWN_ICON_NAME =
  "Unknown, This app version does not recognize this artifact's status. The work may still be in progress.";
const _LEGACY_ICON_NAME = "Status";

const UNRECOGNIZED_STATUS = "BRANCH_MERGED";

function gated(ui: ReactElement) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {ui}
    </FeatureFlagAdapterProvider>
  );
}

function accessibleName(container: HTMLElement): string | null {
  const svg = container.querySelector("svg");
  if (!svg) {
    throw new Error("expected an svg to render");
  }
  return svg.getAttribute("aria-label");
}

describe("the status icons' name for a status this build does not recognize", () => {
  it("names it Unknown, with the sentence, on a Document icon when the gate is open", () => {
    const { container } = gated(
      <DocumentStatusIcon status={UNRECOGNIZED_STATUS as DocumentStatus} />
    );

    expect(accessibleName(container)).toBe(UNKNOWN_ICON_NAME);
  });

  it("names it Unknown, with the sentence, on an Issue icon when the gate is open", () => {
    const { container } = gated(
      <IssueStatusIcon status={UNRECOGNIZED_STATUS as IssueStatus} />
    );

    expect(accessibleName(container)).toBe(UNKNOWN_ICON_NAME);
  });

  it("leaves a recognized status alone when the gate is open", () => {
    expect(
      accessibleName(
        gated(<DocumentStatusIcon status={DocumentStatus.Draft} />).container
      )
    ).toBe("Draft");
    expect(
      accessibleName(
        gated(<IssueStatusIcon status={IssueStatus.Todo} />).container
      )
    ).toBe("Todo");
  });
});
