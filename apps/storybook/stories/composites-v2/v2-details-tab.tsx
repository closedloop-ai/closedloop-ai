import {
  DETAILS_DESIGN_HOST,
  DetailsPriorityEditorHost,
} from "@repo/app/documents/components/details-design/details-design-preview-host";
import { ArtifactPlainPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import {
  branchDetailsTabConfig,
  documentDetailsTabConfig,
  issueDetailsTabConfig,
  sessionDetailsTabConfig,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import type {
  DetailsTabConfig,
  DetailsTabMockedArtifactType,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";

export function DetailsTabPanel({ config }: { config: DetailsTabConfig }) {
  return (
    <ArtifactPlainPanel label="Details">
      <DetailsTabSections
        config={config}
        priorityEditor={DetailsPriorityEditorHost}
      />
    </ArtifactPlainPanel>
  );
}

export function DetailsTabFrame({ config }: { config: DetailsTabConfig }) {
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">
        <DetailsTabPanel config={config} />
      </div>
    </TooltipProvider>
  );
}

export function detailsTabFixtureConfig(
  type: DetailsTabMockedArtifactType
): DetailsTabConfig {
  switch (type) {
    case "session":
      return sessionDetailsTabConfig(DETAILS_DESIGN_HOST);
    case "branch":
      return branchDetailsTabConfig(DETAILS_DESIGN_HOST);
    case "document":
      return documentDetailsTabConfig(DETAILS_DESIGN_HOST);
    case "issue":
      return issueDetailsTabConfig(DETAILS_DESIGN_HOST);
    default: {
      const unhandled: never = type;
      return unhandled;
    }
  }
}
