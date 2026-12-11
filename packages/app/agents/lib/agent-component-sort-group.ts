import type { AgentComponent } from "@repo/api/src/types/agent-component";
import {
  AgentComponentGroupBy,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  AGENT_COMPONENT_KIND_ORDER,
  HARNESS_LABEL,
  kindPlural,
} from "@repo/api/src/utils/agent-component-reduce";
import { AGENT_COMPONENT_NO_AUTHORS_LABEL } from "./agent-component-authors";

export type AgentComponentGroup = {
  label: string;
  items: AgentComponent[];
};

export function groupAgentComponentRows(
  rows: AgentComponent[],
  groupBy: AgentComponentGroupBy
): AgentComponentGroup[] {
  switch (groupBy) {
    case AgentComponentGroupBy.None: {
      return [{ label: "", items: rows }];
    }

    case AgentComponentGroupBy.Type: {
      const byKind = new Map<string, AgentComponent[]>(
        AGENT_COMPONENT_KIND_ORDER.map((kind) => [kind, []])
      );
      const extraKinds: string[] = [];
      for (const row of rows) {
        const bucket = byKind.get(row.kind);
        if (bucket) {
          bucket.push(row);
        } else {
          byKind.set(row.kind, [row]);
          extraKinds.push(row.kind);
        }
      }
      const orderedKinds: string[] = [
        ...AGENT_COMPONENT_KIND_ORDER,
        ...extraKinds,
      ];
      return orderedKinds.map((kind) => ({
        label: kindPlural(kind),
        items: byKind.get(kind) ?? [],
      }));
    }

    case AgentComponentGroupBy.Collaborators: {
      const byCollaborator = new Map<string, AgentComponent[]>();
      const noAuthors: AgentComponent[] = [];
      for (const row of rows) {
        if (row.collaborators.length === 0) {
          noAuthors.push(row);
          continue;
        }
        for (const collaborator of row.collaborators) {
          const bucket = byCollaborator.get(collaborator);
          if (bucket) {
            bucket.push(row);
          } else {
            byCollaborator.set(collaborator, [row]);
          }
        }
      }
      const groups: AgentComponentGroup[] = [...byCollaborator.keys()]
        .sort((a, b) => a.localeCompare(b))
        .map((collaborator) => ({
          label: collaborator,
          items: byCollaborator.get(collaborator) ?? [],
        }));
      if (noAuthors.length > 0) {
        groups.push({
          label: AGENT_COMPONENT_NO_AUTHORS_LABEL,
          items: noAuthors,
        });
      }
      return groups;
    }

    case AgentComponentGroupBy.Harness: {
      const HARNESS_ORDER: readonly Harness[] = [
        Harness.Both,
        Harness.Claude,
        Harness.Codex,
        Harness.Opencode,
      ];
      const byHarness = new Map<Harness, AgentComponent[]>(
        HARNESS_ORDER.map((h) => [h, []])
      );
      for (const row of rows) {
        byHarness.get(row.harness)?.push(row);
      }
      return HARNESS_ORDER.filter(
        (h) => (byHarness.get(h)?.length ?? 0) > 0
      ).map((h) => ({
        label: HARNESS_LABEL[h],
        items: byHarness.get(h) ?? [],
      }));
    }

    default: {
      const _exhaustive: never = groupBy;
      return _exhaustive;
    }
  }
}
