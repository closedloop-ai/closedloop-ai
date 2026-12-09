"use client";

import { buildCustomFieldFilterGroups } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-custom-field-model";
import {
  buildExtensionFilterGroups,
  buildFilterViewModel,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { useEffect, useState } from "react";

const NO_MENU_ARTIFACTS: GenericArtifact[] = [];

export function artifactListBaseFilterViewModel({
  artifacts,
  controller,
  currentUser,
  derivedViewModel,
  facetsPending,
}: {
  artifacts: GenericArtifact[];
  controller: ArtifactListShellController;
  currentUser: { id: string; name: string };
  derivedViewModel: ReturnType<typeof buildFilterViewModel>;
  facetsPending: boolean;
}) {
  const menuArtifacts = facetsPending ? NO_MENU_ARTIFACTS : artifacts;
  return {
    ...(facetsPending
      ? buildFilterViewModel(NO_MENU_ARTIFACTS, currentUser)
      : derivedViewModel),
    hidePriority: true,
    showTags: true,
    additionalFacetGroups: buildCustomFieldFilterGroups(
      controller.customFields,
      menuArtifacts,
      controller.customFieldFilters,
      controller.setCustomFieldFilters
    ).concat(
      buildExtensionFilterGroups(
        controller.extensionColumns,
        menuArtifacts,
        controller.extensionFilters,
        controller.setExtensionFilters
      )
    ),
  };
}

export function useReportFilterSurfaceOpen(
  onChange: ((open: boolean) => void) | undefined,
  toolbarMenuOpen: boolean
): (open: boolean) => void {
  const [headerFilterOpen, setHeaderFilterOpen] = useState(false);
  const open = toolbarMenuOpen || headerFilterOpen;
  useEffect(() => {
    onChange?.(open);
  }, [onChange, open]);
  return setHeaderFilterOpen;
}
