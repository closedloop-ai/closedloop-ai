"use client";

import { GridInteractionContract } from "@repo/design-system/components/ui/grid-interaction-contract";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import type { GenericArtifactListShellProps } from "./artifact-list-model";
import { GenericArtifactListShell } from "./artifact-shells";
import { PreviewNavigationHost } from "./preview-navigation-host";

export type GridInteractionArtifactListSurfaceProps =
  GenericArtifactListShellProps & {
    navigationAdapter?: NavigationAdapter;
  };

export function GridInteractionArtifactListSurface({
  navigationAdapter,
  ...props
}: GridInteractionArtifactListSurfaceProps) {
  return (
    <PreviewNavigationHost adapter={navigationAdapter}>
      <GridInteractionContract>
        <GenericArtifactListShell {...props} />
      </GridInteractionContract>
    </PreviewNavigationHost>
  );
}
