import { DocumentStatus, IssueStatus } from "@closedloop-ai/loops-api/document";
import { ARTIFACT_STATUS_LABEL_HONESTY_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";
import {
  ArtifactStatusEditSurface,
  ArtifactStatusReadOnlyReason,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";
import {
  toArtifactStatusFromDocument,
  toArtifactStatusFromIssue,
  toArtifactStatusFromSession,
} from "@repo/api/src/types/artifact-status-mapping";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import type {
  ArtifactStatusFacet,
  ArtifactStatusView,
} from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useState } from "react";

const UNRECOGNIZED_RAW_STATUS = "BRANCH_MERGED";

const DOCUMENT_VIEW: ArtifactStatusView = {
  artifactId: "doc-1",
  normalized: toArtifactStatusFromDocument(DocumentStatus.Draft),
  raw: DocumentStatus.Draft,
  vocabulary: ArtifactStatusVocabulary.Document,
};

const UNRECOGNIZED_VIEW: ArtifactStatusView = {
  artifactId: "doc-2",
  normalized: toArtifactStatusFromDocument(UNRECOGNIZED_RAW_STATUS),
  raw: UNRECOGNIZED_RAW_STATUS,
  vocabulary: ArtifactStatusVocabulary.Document,
};

const SESSION_VIEW: ArtifactStatusView = {
  artifactId: "session-1",
  normalized: toArtifactStatusFromSession("active"),
  raw: "active",
  vocabulary: ArtifactStatusVocabulary.Session,
};

const ISSUE_FACET: ArtifactStatusFacet = {
  normalized: toArtifactStatusFromIssue(IssueStatus.InProgress),
  raw: IssueStatus.InProgress,
  vocabulary: ArtifactStatusVocabulary.Issue,
};

function ArtifactStatusVariantGallery() {
  return (
    <div className="flex flex-col gap-4">
      <VariantRow name={ArtifactStatusVariant.Display}>
        <ArtifactStatus
          variant={ArtifactStatusVariant.Display}
          view={DOCUMENT_VIEW}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.Icon}>
        <ArtifactStatus
          variant={ArtifactStatusVariant.Icon}
          view={DOCUMENT_VIEW}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.Badge}>
        <ArtifactStatus
          variant={ArtifactStatusVariant.Badge}
          view={DOCUMENT_VIEW}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.CompactCell}>
        <ArtifactStatus
          variant={ArtifactStatusVariant.CompactCell}
          view={DOCUMENT_VIEW}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.DetailField}>
        <ArtifactStatus
          variant={ArtifactStatusVariant.DetailField}
          view={DOCUMENT_VIEW}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.Editor}>
        <EditorHost />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.FilterOption}>
        <ArtifactStatus
          facet={ISSUE_FACET}
          variant={ArtifactStatusVariant.FilterOption}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.BulkOption}>
        <ArtifactStatus
          facet={ISSUE_FACET}
          variant={ArtifactStatusVariant.BulkOption}
        />
      </VariantRow>
      <VariantRow name={ArtifactStatusVariant.BoardLane}>
        <ArtifactStatus
          facet={ISSUE_FACET}
          variant={ArtifactStatusVariant.BoardLane}
        />
      </VariantRow>
    </div>
  );
}

function EditorHost() {
  const [view, setView] = useState<ArtifactStatusView>({
    artifactId: "doc-3",
    normalized: toArtifactStatusFromDocument(DocumentStatus.InReview),
    raw: DocumentStatus.InReview,
    vocabulary: ArtifactStatusVocabulary.Document,
  });

  return (
    <ArtifactStatus
      capability={{
        allowedTargets: [
          DocumentStatus.Approved,
          DocumentStatus.ChangesRequested,
          DocumentStatus.Obsolete,
        ],
        editable: true,
      }}
      onCommit={(commit) => {
        setView((current) => ({
          ...current,
          normalized: toArtifactStatusFromDocument(commit.to),
          raw: commit.to,
        }));
      }}
      surface={ArtifactStatusEditSurface.Detail}
      variant={ArtifactStatusVariant.Editor}
      view={view}
    />
  );
}

function VariantRow({
  children,
  name,
}: Readonly<{ children: ReactNode; name: string }>) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-32 shrink-0 text-muted-foreground text-xs">
        {name}
      </span>
      {children}
    </div>
  );
}

const meta = {
  title: "Primitives v1.0/Feedback & Status/Artifact Status",
  component: ArtifactStatusVariantGallery,
  tags: ["deprecated", "autodocs"],
} satisfies Meta<typeof ArtifactStatusVariantGallery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AllVariants: Story = {
  tags: ["!manifest"],
};

export const Display: Story = {
  render: () => (
    <ArtifactStatus
      variant={ArtifactStatusVariant.Display}
      view={DOCUMENT_VIEW}
    />
  ),
};

export const Icon: Story = {
  render: () => (
    <ArtifactStatus variant={ArtifactStatusVariant.Icon} view={DOCUMENT_VIEW} />
  ),
};

export const Badge: Story = {
  render: () => (
    <ArtifactStatus
      variant={ArtifactStatusVariant.Badge}
      view={DOCUMENT_VIEW}
    />
  ),
};

export const CompactCell: Story = {
  render: () => (
    <ArtifactStatus
      variant={ArtifactStatusVariant.CompactCell}
      view={DOCUMENT_VIEW}
    />
  ),
};

export const DetailField: Story = {
  render: () => (
    <ArtifactStatus
      variant={ArtifactStatusVariant.DetailField}
      view={DOCUMENT_VIEW}
    />
  ),
};

export const Editor: Story = { render: () => <EditorHost /> };

export const FilterOption: Story = {
  render: () => (
    <ArtifactStatus
      facet={ISSUE_FACET}
      variant={ArtifactStatusVariant.FilterOption}
    />
  ),
};

export const BulkOption: Story = {
  render: () => (
    <ArtifactStatus
      facet={ISSUE_FACET}
      variant={ArtifactStatusVariant.BulkOption}
    />
  ),
};

export const BoardLane: Story = {
  render: () => (
    <ArtifactStatus
      facet={ISSUE_FACET}
      variant={ArtifactStatusVariant.BoardLane}
    />
  ),
};

export const UnrecognizedStatus: Story = {
  render: () => (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <div className="flex flex-col gap-4">
        <VariantRow name={ArtifactStatusVariant.Display}>
          <ArtifactStatus
            variant={ArtifactStatusVariant.Display}
            view={UNRECOGNIZED_VIEW}
          />
        </VariantRow>
        <VariantRow name={ArtifactStatusVariant.Icon}>
          <ArtifactStatus
            variant={ArtifactStatusVariant.Icon}
            view={UNRECOGNIZED_VIEW}
          />
        </VariantRow>
        <VariantRow name={ArtifactStatusVariant.Badge}>
          <ArtifactStatus
            variant={ArtifactStatusVariant.Badge}
            view={UNRECOGNIZED_VIEW}
          />
        </VariantRow>
      </div>
    </FeatureFlagAdapterProvider>
  ),
};

export const ReadOnlyCapability: Story = {
  render: () => (
    <ArtifactStatus
      capability={{
        editable: false,
        reason: ArtifactStatusReadOnlyReason.MachineWritten,
      }}
      onCommit={() => undefined}
      surface={ArtifactStatusEditSurface.Detail}
      variant={ArtifactStatusVariant.Editor}
      view={SESSION_VIEW}
    />
  ),
};

export const NoAllowedTargets: Story = {
  render: () => (
    <ArtifactStatus
      capability={{ allowedTargets: [], editable: true }}
      onCommit={() => undefined}
      surface={ArtifactStatusEditSurface.Detail}
      variant={ArtifactStatusVariant.Editor}
      view={DOCUMENT_VIEW}
    />
  ),
};
