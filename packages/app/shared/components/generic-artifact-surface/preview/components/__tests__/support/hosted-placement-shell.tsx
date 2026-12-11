import { useCallback, useState } from "react";
import { PageUrlNavigation } from "../../../../../../test-fixtures/page-url-navigation";
import type { GenericArtifact } from "../../../fixtures";
import { useGenericArtifactListController } from "../../artifact-list-shell-controller";
import { GenericArtifactListView } from "../../artifact-shells";

const PLACEMENT_HIERARCHY = { maxVisibleLevels: 4 };

function noop() {
  return undefined;
}

export function HostedPlacementShell(
  props: Parameters<typeof PlacementShell>[0]
) {
  return (
    <PageUrlNavigation>
      <PlacementShell {...props} />
    </PageUrlNavigation>
  );
}

function PlacementShell({
  artifacts: initialArtifacts,
  canGroupDropField,
  canPlaceRow,
  groupDropWritesOrder,
  manualOrdering,
  offered = true,
  onRowPointerDown,
}: {
  artifacts: GenericArtifact[];
  canGroupDropField?: (field: string) => boolean;
  canPlaceRow?: (artifact: GenericArtifact) => boolean;
  groupDropWritesOrder?: boolean;
  manualOrdering: boolean;
  offered?: boolean;
  onRowPointerDown?: (artifactId: string) => void;
}) {
  const [artifacts, setArtifacts] = useState(initialArtifacts);
  const onArtifactsChange = useCallback(
    (next: readonly GenericArtifact[]) => setArtifacts([...next]),
    []
  );
  const controller = useGenericArtifactListController({
    artifacts,
    controlledArtifacts: true,
    hierarchy: PLACEMENT_HIERARCHY,
    manualOrdering,
    onArtifactsChange,
    onOpenArtifact: noop,
  });
  return (
    <GenericArtifactListView
      controller={controller}
      host={{
        canGroupDropField,
        groupDropWritesOrder,
        rowPlacement: {
          offered,
          canDrop: () => true,
          canPlaceRow,
          enabled: manualOrdering,
          onDrop: () => undefined,
          onRowPointerDown,
        },
      }}
    />
  );
}
