import { DocumentStatus, IssueStatus } from "@closedloop-ai/loops-api/document";
import {
  artifactStatusLabels,
  DocumentStatusBadge,
  IssueStatusBadge,
} from "@repo/app/shared/components/status-badge";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "@repo/app/shared/lib/artifact-status-labels";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

const UNKNOWN_STATUS_WORD = "Unknown";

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

function badgeClassName(ui: ReactElement, gate: "open" | "shut"): string {
  const { container } = gate === "open" ? gated(ui) : render(ui);
  const badge = container.firstElementChild;
  if (!badge) {
    throw new Error("badge did not render");
  }
  return badge.className;
}

describe("one label declaration per status vocabulary", () => {
  it("re-binds the canonical Document map rather than holding a second copy", () => {
    expect(artifactStatusLabels).toBe(DOCUMENT_STATUS_LABELS);
  });
});

describe("the status badges' answer for a status this build does not recognize", () => {
  it("renders the honest word on a Document badge when the gate is open", () => {
    gated(
      <DocumentStatusBadge status={UNRECOGNIZED_STATUS as DocumentStatus} />
    );

    expect(screen.getByText(UNKNOWN_STATUS_WORD)).toBeInTheDocument();
    expect(screen.queryByText(UNRECOGNIZED_STATUS)).toBeNull();
  });

  it("renders the honest word on an Issue badge when the gate is open", () => {
    gated(<IssueStatusBadge status={UNRECOGNIZED_STATUS as IssueStatus} />);

    expect(screen.getByText(UNKNOWN_STATUS_WORD)).toBeInTheDocument();
    expect(screen.queryByText(UNRECOGNIZED_STATUS)).toBeNull();
  });

  it("still renders a recognized status in its own words when the gate is open", () => {
    gated(
      <DocumentStatusBadge status={"CHANGES_REQUESTED" as DocumentStatus} />
    );

    expect(screen.getByText("Changes Requested")).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_STATUS_WORD)).toBeNull();
  });
});

describe("an unrecognized status is not dressed as a status this build knows", () => {
  it("parts a Document badge from Draft when the gate is open", () => {
    const unknown = badgeClassName(
      <DocumentStatusBadge status={UNRECOGNIZED_STATUS as DocumentStatus} />,
      "open"
    );
    const draft = badgeClassName(
      <DocumentStatusBadge status={DocumentStatus.Draft} />,
      "open"
    );

    expect(unknown).not.toBe(draft);
  });

  it("parts an Issue badge from Backlog when the gate is open", () => {
    const unknown = badgeClassName(
      <IssueStatusBadge status={UNRECOGNIZED_STATUS as IssueStatus} />,
      "open"
    );
    const backlog = badgeClassName(
      <IssueStatusBadge status={IssueStatus.Backlog} />,
      "open"
    );

    expect(unknown).not.toBe(backlog);
    expect(
      screen.getByText(ISSUE_STATUS_LABELS[IssueStatus.Backlog])
    ).toBeInTheDocument();
  });

  it("leaves a recognized status wearing its own treatment when the gate is open", () => {
    const approved = badgeClassName(
      <DocumentStatusBadge status={DocumentStatus.Approved} />,
      "open"
    );
    const unknown = badgeClassName(
      <DocumentStatusBadge status={UNRECOGNIZED_STATUS as DocumentStatus} />,
      "open"
    );

    expect(approved).not.toBe(unknown);
    expect(
      screen.getByText(DOCUMENT_STATUS_LABELS[DocumentStatus.Approved])
    ).toBeInTheDocument();
  });

  it("gives both vocabularies the same unknown treatment", () => {
    const documentUnknown = badgeClassName(
      <DocumentStatusBadge status={UNRECOGNIZED_STATUS as DocumentStatus} />,
      "open"
    );
    const issueUnknown = badgeClassName(
      <IssueStatusBadge status={UNRECOGNIZED_STATUS as IssueStatus} />,
      "open"
    );

    expect(documentUnknown).toBe(issueUnknown);
  });
});
