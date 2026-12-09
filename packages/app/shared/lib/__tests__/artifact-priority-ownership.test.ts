import {
  PRIORITY_BEARING_ENTITY_TYPES,
  SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { useUpdateSessionPriority } from "@repo/app/agents/hooks/use-update-session-priority";
import { agentSessionToSessionTableRow } from "@repo/app/agents/lib/session-table-row";
import { SESSIONS_COLUMN_SPECS } from "@repo/app/agents/lib/sessions-table-columns";
import { APPROVED_BRANCH_COLUMN_SPECS } from "@repo/app/branches/components/approved-branches-grid-adapter";
import { createHttpBranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { useUpdateBranchPriority } from "@repo/app/branches/hooks/use-update-branch-priority";
import { adaptBranchRow } from "@repo/app/branches/lib/branch-row-adapter";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { documentRowFromArtifact } from "@repo/app/documents/lib/artifact-row-adapter";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import { useUpdateProjectPriority } from "@repo/app/projects/hooks/use-projects";
import { ArtifactPriority } from "@repo/app/shared/components/artifact-priority/artifact-priority";
import { EditablePriorityTableCell } from "@repo/app/shared/components/generic-artifact-surface/semantic-cells";
import { IssuePriorityBadge } from "@repo/app/shared/components/status-badge";
import {
  ALL_ARTIFACT_COLUMNS,
  DocumentColumn,
  PROJECT_DEFAULT_COLUMNS,
} from "@repo/app/shared/hooks/use-column-visibility";
import {
  ARTIFACT_PRIORITY_OWNERSHIP,
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPriorityLayer,
  ArtifactPriorityState,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { DEFAULT_PRIORITY } from "@repo/app/shared/lib/priority-constants";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";

const APPROVED_VARIANTS = [
  "icon-only",
  "label",
  "badge",
  "compact-cell",
  "editor",
  "filter",
  "bulk-action",
  "board-card",
  "detail-field",
];
const APPROVED_STATES = [
  "loading",
  "none",
  "unknown",
  "error",
  "disabled",
  "read-only",
  "selected",
  "focus-visible",
  "hover",
  "editing",
  "mutation-activity",
];
const OWNED_LAYERS = [
  "presentation",
  "domain-mapping",
  "data-access",
  "mutation",
];
const DECLARED_SURFACES = ["artifact", "project", "branch", "session"];

const RESOLVED_MODULES: Readonly<Record<string, unknown>> = {
  "@repo/design-system/lib/priority-order": PRIORITY_LABEL_NONE,
  "@repo/app/shared/components/artifact-priority/artifact-priority":
    ArtifactPriority,
  "@repo/app/documents/components/artifact-priority/artifact-priority-editor":
    ArtifactPriorityEditor,
  "@repo/app/shared/components/status-badge": IssuePriorityBadge,
  "@repo/app/shared/components/generic-artifact-surface/semantic-cells":
    EditablePriorityTableCell,
  "@repo/app/shared/lib/priority-constants": DEFAULT_PRIORITY,
  "@repo/app/documents/lib/artifact-row-adapter": documentRowFromArtifact,
  "@repo/app/documents/lib/group-by": NO_PRIORITY_LABEL,
  "@repo/app/projects/hooks/use-projects": useUpdateProjectPriority,
  "@repo/app/branches/components/approved-branches-grid-adapter":
    APPROVED_BRANCH_COLUMN_SPECS,
  "@repo/app/agents/lib/sessions-table-columns": SESSIONS_COLUMN_SPECS,
  "@repo/app/agents/lib/session-table-row": agentSessionToSessionTableRow,
  "@repo/app/branches/lib/branch-row-adapter": adaptBranchRow,
  "@repo/app/agents/data-source/agent-sessions-data-source":
    createHttpAgentSessionsDataSource,
  "@repo/app/branches/data-source/branches-data-source":
    createHttpBranchesDataSource,
  "@repo/app/agents/hooks/use-update-session-priority":
    useUpdateSessionPriority,
  "@repo/app/branches/hooks/use-update-branch-priority":
    useUpdateBranchPriority,
};

const SURFACE_COLUMN_INVENTORIES: Readonly<
  Record<ArtifactPrioritySurface, readonly { id: string }[]>
> = {
  [ArtifactPrioritySurface.Artifact]: ALL_ARTIFACT_COLUMNS.map((id) => ({
    id,
  })),
  [ArtifactPrioritySurface.Project]: PROJECT_DEFAULT_COLUMNS.map((id) => ({
    id,
  })),
  [ArtifactPrioritySurface.Branch]: APPROVED_BRANCH_COLUMN_SPECS,
  [ArtifactPrioritySurface.Session]: SESSIONS_COLUMN_SPECS,
};

const EXPECTED_ALLOWS_UNSET: Readonly<
  Record<ArtifactPrioritySurface, boolean>
> = {
  [ArtifactPrioritySurface.Artifact]: true,
  [ArtifactPrioritySurface.Project]: true,
  [ArtifactPrioritySurface.Branch]: true,
  [ArtifactPrioritySurface.Session]: true,
};

const SURFACE_ENTITY_TYPE: Readonly<
  Record<ArtifactPrioritySurface, SearchEntityType>
> = {
  [ArtifactPrioritySurface.Artifact]: SearchEntityType.Document,
  [ArtifactPrioritySurface.Project]: SearchEntityType.Project,
  [ArtifactPrioritySurface.Branch]: SearchEntityType.Branch,
  [ArtifactPrioritySurface.Session]: SearchEntityType.AgentSession,
};

function hasPriorityColumn(specs: readonly { id: string }[]): boolean {
  return specs.some((spec) => spec.id.toLowerCase().includes("priority"));
}

describe("artifact priority contract vocabulary", () => {
  it("expresses every approved variant as one vocabulary", () => {
    expect(Object.values(ArtifactPriorityVariant).sort()).toEqual(
      [...APPROVED_VARIANTS].sort()
    );
  });

  it("expresses every approved state", () => {
    expect(Object.values(ArtifactPriorityState).sort()).toEqual(
      [...APPROVED_STATES].sort()
    );
  });

  it("keeps unknown a state of its own, not a spelling of none", () => {
    expect(ArtifactPriorityState.Unknown).not.toBe(ArtifactPriorityState.None);
  });

  it("names an owner for every layer", () => {
    expect(Object.keys(ARTIFACT_PRIORITY_OWNERSHIP).sort()).toEqual(
      [...OWNED_LAYERS].sort()
    );
    for (const layer of Object.values(ArtifactPriorityLayer)) {
      expect(ARTIFACT_PRIORITY_OWNERSHIP[layer].owner.length).toBeGreaterThan(
        0
      );
    }
  });

  it("names every priority mutation writer", () => {
    const owner =
      ARTIFACT_PRIORITY_OWNERSHIP[ArtifactPriorityLayer.Mutation].owner;

    expect(owner).toContain("PUT /documents/[id]");
    expect(owner).toContain("PUT /projects/[id]");
    expect(owner).toContain("PATCH /agent-sessions/[id]");
    expect(owner).toContain("PATCH /branches/[id]");
    expect(owner).toContain("decompose-handler");
    expect(owner).toContain("documentService.create");
    expect(owner).toContain("pre-PRD-797 Desktop builds");
  });

  it("names only modules whose export this file still imports", () => {
    const declared = Object.values(ArtifactPriorityLayer).flatMap(
      (layer) => ARTIFACT_PRIORITY_OWNERSHIP[layer].modules
    );
    expect(declared.length).toBeGreaterThan(0);
    for (const specifier of declared) {
      expect(Object.hasOwn(RESOLVED_MODULES, specifier)).toBe(true);
    }
  });

  it("leaves no resolved module unclaimed by a declaration", () => {
    const declared = new Set([
      ...Object.values(ArtifactPriorityLayer).flatMap(
        (layer) => ARTIFACT_PRIORITY_OWNERSHIP[layer].modules
      ),
      ...Object.values(ArtifactPrioritySurface).map(
        (surface) => ARTIFACT_PRIORITY_SUPPORT[surface].adapter
      ),
    ]);
    expect(Object.keys(RESOLVED_MODULES).sort()).toEqual([...declared].sort());
  });
});

describe("artifact priority surface support", () => {
  it("declares every surface", () => {
    expect(Object.keys(ARTIFACT_PRIORITY_SUPPORT).sort()).toEqual(
      [...DECLARED_SURFACES].sort()
    );
  });

  it("supports the artifact surface, which renders a Priority column", () => {
    const artifact =
      ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact];
    expect(artifact.supported).toBe(true);
    expect(ALL_ARTIFACT_COLUMNS).toContain(DocumentColumn.Priority);
  });

  it("states per surface whether a priority it carries can be cleared", () => {
    const artifact =
      ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact];
    const project = ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Project];
    expect(artifact.supported).toBe(true);
    expect(project.supported).toBe(true);
    expect(artifact.supported === true && artifact.allowsUnset).toBe(true);
    expect(project.supported === true && project.allowsUnset).toBe(true);
    for (const surface of Object.values(ArtifactPrioritySurface)) {
      const support = ARTIFACT_PRIORITY_SUPPORT[surface];
      expect(
        support.supported === true && support.allowsUnset,
        `surface ${surface}`
      ).toBe(EXPECTED_ALLOWS_UNSET[surface]);
    }
  });

  it("supports branches, which render a Priority column", () => {
    const branch = ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Branch];
    expect(branch.supported).toBe(true);
    expect(branch.supported === true && branch.allowsUnset).toBe(true);
    expect(hasPriorityColumn(APPROVED_BRANCH_COLUMN_SPECS)).toBe(true);
  });

  it("supports sessions, which render a Priority column", () => {
    const session = ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Session];
    expect(session.supported).toBe(true);
    expect(session.supported === true && session.allowsUnset).toBe(true);
    expect(hasPriorityColumn(SESSIONS_COLUMN_SPECS)).toBe(true);
  });

  it("matches every declaration against what its surface renders", () => {
    for (const surface of Object.values(ArtifactPrioritySurface)) {
      expect(hasPriorityColumn(SURFACE_COLUMN_INVENTORIES[surface])).toBe(
        ARTIFACT_PRIORITY_SUPPORT[surface].supported
      );
    }
  });

  it("names only adapters whose export this file still imports", () => {
    for (const surface of Object.values(ArtifactPrioritySurface)) {
      expect(
        Object.hasOwn(
          RESOLVED_MODULES,
          ARTIFACT_PRIORITY_SUPPORT[surface].adapter
        )
      ).toBe(true);
    }
  });

  it("agrees with the server about which kinds carry a priority", () => {
    const supportedKinds = Object.values(ArtifactPrioritySurface)
      .filter((surface) => ARTIFACT_PRIORITY_SUPPORT[surface].supported)
      .map((surface) => SURFACE_ENTITY_TYPE[surface])
      .sort();
    expect(supportedKinds).toEqual([...PRIORITY_BEARING_ENTITY_TYPES].sort());
  });
});
