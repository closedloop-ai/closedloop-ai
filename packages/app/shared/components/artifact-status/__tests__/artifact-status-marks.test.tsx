import { DocumentStatus } from "@closedloop-ai/loops-api/document";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
  LEGACY_UNKNOWN_STATUS_ICON_LABEL,
  UNKNOWN_ARTIFACT_STATUS_DISPLAY,
} from "@repo/api/src/types/artifact-status-display";
import {
  toArtifactStatusFromDocument,
  toArtifactStatusFromSession,
} from "@repo/api/src/types/artifact-status-mapping";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusFullLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import type { ArtifactStatusView } from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

const UNRECOGNIZED_RAW_STATUS = "BRANCH_MERGED";

const UNRECOGNIZED_VIEW: ArtifactStatusView = {
  artifactId: "doc-1",
  normalized: toArtifactStatusFromDocument(UNRECOGNIZED_RAW_STATUS),
  raw: UNRECOGNIZED_RAW_STATUS,
  vocabulary: ArtifactStatusVocabulary.Document,
};

describe("Sessions status badges", () => {
  it.each([
    [SESSION_STATUS.ACTIVE, "text-info-foreground"],
    [SESSION_STATUS.INACTIVE, "text-success-foreground"],
  ])("uses a legible foreground token for %s", (raw, tone) => {
    const view = {
      artifactId: "session-1",
      normalized: toArtifactStatusFromSession(raw),
      raw,
      vocabulary: ArtifactStatusVocabulary.Session,
    };
    render(
      <ArtifactStatus variant={ArtifactStatusVariant.Badge} view={view} />
    );

    expect(screen.getByLabelText(artifactStatusFullLabel(view))).toHaveClass(
      tone
    );
  });
});

describe("the champion's answer for a status it cannot place", () => {
  it("names the unknown status in full when ISS-9560's gate is open", () => {
    renderWithLabelHonesty(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Icon}
        view={UNRECOGNIZED_VIEW}
      />
    );

    expect(
      screen.getByLabelText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName)
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(LEGACY_UNKNOWN_STATUS_ICON_LABEL)
    ).not.toBeInTheDocument();
  });

  it("draws it with a different mark from a status this build CAN place", () => {
    const unrecognized = render(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Icon}
        view={UNRECOGNIZED_VIEW}
      />
    );
    const unrecognizedMark = markGeometry(unrecognized.container);
    unrecognized.unmount();

    const recognized = render(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Icon}
        view={{
          artifactId: "doc-3",
          normalized: toArtifactStatusFromDocument(DocumentStatus.Draft),
          raw: DocumentStatus.Draft,
          vocabulary: ArtifactStatusVocabulary.Document,
        }}
      />
    );

    expect(markGeometry(recognized.container)).not.toBe(unrecognizedMark);
  });

  it.each(["stale", "unknown"])(
    "folds a retired/unrecognized session spelling (%s) to the generic unknown root",
    (raw) => {
      renderWithLabelHonesty(
        <ArtifactStatus
          variant={ArtifactStatusVariant.Icon}
          view={{
            artifactId: "session-1",
            normalized: toArtifactStatusFromSession(raw),
            raw,
            vocabulary: ArtifactStatusVocabulary.Session,
          }}
        />
      );

      expect(
        screen.getByLabelText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName)
      ).toBeInTheDocument();
    }
  );

  it("offers no explanation for a row that stored no status at all", () => {
    renderWithLabelHonesty(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Icon}
        view={{
          artifactId: "doc-2",
          normalized: toArtifactStatusFromDocument(null),
          raw: null,
          vocabulary: ArtifactStatusVocabulary.Document,
        }}
      />
    );

    expect(
      screen.getByLabelText(ARTIFACT_STATUS_DISPLAY_LABELS.unknown)
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName)
    ).not.toBeInTheDocument();
  });
});

describe("a detail produced by another vocabulary", () => {
  it("degrades the WORD to the root, as the mark already degrades", () => {
    render(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Display}
        view={{
          artifactId: "session-2",
          normalized: toArtifactStatusFromDocument(DocumentStatus.Approved),
          raw: DocumentStatus.Approved,
          vocabulary: ArtifactStatusVocabulary.Session,
        }}
      />
    );

    expect(
      screen.getByText(ARTIFACT_STATUS_DISPLAY_LABELS.done)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.DocumentApproved]
      )
    ).not.toBeInTheDocument();
  });

  it("renders the universal root before the detail its vocabulary produced", () => {
    const approved = render(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Display}
        view={{
          artifactId: "doc-2",
          normalized: toArtifactStatusFromDocument(DocumentStatus.Approved),
          raw: DocumentStatus.Approved,
          vocabulary: ArtifactStatusVocabulary.Document,
        }}
      />
    );

    expect(
      screen.getByText(ARTIFACT_STATUS_DISPLAY_LABELS.done)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.DocumentApproved]
      )
    ).toBeInTheDocument();

    const approvedMark = markGeometry(approved.container);
    approved.unmount();
    const rootOnly = render(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Display}
        view={{
          artifactId: "issue-1",
          normalized: { root: DISPLAYED_ARTIFACT_STATUS.Done },
          raw: "DONE",
          vocabulary: ArtifactStatusVocabulary.Issue,
        }}
      />
    );

    expect(markGeometry(rootOnly.container)).toBe(approvedMark);
  });

  it("gives an icon-only row the complete root and detail value", () => {
    render(
      <ArtifactStatus
        variant={ArtifactStatusVariant.Icon}
        view={{
          artifactId: "doc-2",
          normalized: toArtifactStatusFromDocument(DocumentStatus.Approved),
          raw: DocumentStatus.Approved,
          vocabulary: ArtifactStatusVocabulary.Document,
        }}
      />
    );

    expect(screen.getByLabelText("Done, Approved")).toBeInTheDocument();
  });
});

function markGeometry(container: HTMLElement): string {
  const svg = container.querySelector("svg");
  if (svg === null) {
    throw new Error("the icon variant rendered no mark at all");
  }
  return svg.innerHTML;
}

function renderWithLabelHonesty(ui: ReactNode) {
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
