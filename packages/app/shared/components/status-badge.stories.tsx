import type {
  DocumentStatus,
  IssueStatus,
} from "@closedloop-ai/loops-api/document";
import {
  ARTIFACT_STATUS_LABEL_HONESTY_FEATURE_FLAG_KEY,
  UNIVERSAL_ARTIFACT_STATUS_FLAG_KEY,
} from "@repo/api/src/__tests__/support/retired-feature-flag-keys";
import {
  DocumentStatusBadge,
  IssuePriorityBadge,
  IssueStatusBadge,
} from "@repo/app/shared/components/status-badge";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  mockDocumentStatusOptions,
  mockIssuePriorityOptions,
  mockIssueStatusOptions,
} from "@repo/app/shared/lib/domain-mock-data";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";

const UNRECOGNIZED_STATUS = "BRANCH_MERGED";

const BadgeGallery = () => (
  <div className="grid gap-6 md:grid-cols-2">
    <BadgeSection
      items={mockDocumentStatusOptions.map((value) => ({
        label: value,
        badge: <DocumentStatusBadge status={value} />,
      }))}
      title="Document statuses"
    />
    <BadgeSection
      items={mockIssueStatusOptions.map((value) => ({
        label: value,
        badge: <IssueStatusBadge status={value} />,
      }))}
      title="Issue statuses"
    />
    <BadgeSection
      items={mockIssuePriorityOptions.map((value) => ({
        label: value,
        badge: <IssuePriorityBadge priority={value} />,
      }))}
      title="Issue priorities"
    />
  </div>
);

function BadgeSection({
  title,
  items,
}: Readonly<{
  title: string;
  items: { label: string; badge: ReactNode }[];
}>) {
  return (
    <section className="space-y-3">
      <h3 className="font-medium text-sm uppercase tracking-wide">{title}</h3>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <div
            className="flex items-center gap-2 rounded-md border px-3 py-2"
            key={item.label}
          >
            {item.badge}
            <span className="text-sm">{item.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

const meta = {
  title: "Composites v1.0/App Shell/Status Badge",
  component: BadgeGallery,
  tags: ["deprecated", "autodocs", "!manifest"],
} satisfies Meta<typeof BadgeGallery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const UniversalArtifactStatus: Story = {
  render: () => (
    <div className="grid gap-6 md:grid-cols-2">
      <BadgeSection
        items={mockDocumentStatusOptions.map((value) => ({
          badge: (
            <DocumentStatusBadge
              artifactId={`document-${value}`}
              status={value}
            />
          ),
          label: value,
        }))}
        title="Document statuses"
      />
      <BadgeSection
        items={mockIssueStatusOptions.map((value) => ({
          badge: (
            <IssueStatusBadge artifactId={`issue-${value}`} status={value} />
          ),
          label: value,
        }))}
        title="Issue statuses"
      />
    </div>
  ),
  parameters: {
    appCore: { enabledFlags: [] },
  },
};

export const UnknownStatus: Story = {
  render: () => (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <BadgeSection
        items={[
          {
            label: "Document badge",
            badge: (
              <DocumentStatusBadge
                status={UNRECOGNIZED_STATUS as DocumentStatus}
              />
            ),
          },
          {
            label: "Issue badge",
            badge: (
              <IssueStatusBadge status={UNRECOGNIZED_STATUS as IssueStatus} />
            ),
          },
        ]}
        title={`Unrecognized status (${UNRECOGNIZED_STATUS})`}
      />
    </FeatureFlagAdapterProvider>
  ),
};
