"use client";

import type {
  AgentComponentHonestSource,
  AgentComponentKind,
  AgentComponentProperties,
} from "@repo/api/src/types/agent-component";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import type { DetailsField } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  DetailsTabArtifactType,
  type DetailsTabConfig,
  DetailsTabFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { automaticField } from "@repo/app/shared/lib/details-field-constructors";
import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { Chip } from "@repo/design-system/components/ui/chip";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "../../lib/agent-component-authors";
import {
  CollaboratorStack,
  kindMeta,
  NO_SOURCE_RECORDED_TITLE,
} from "../../lib/component-meta";

export type AgentDetailDetailsInput = {
  collaborators: readonly string[];
  honestSource: AgentComponentHonestSource | undefined;
  kind: AgentComponentKind;
  properties: AgentComponentProperties;
  source: string;
};

export function AgentDetailDetails(props: AgentDetailDetailsInput) {
  return (
    <DetailsTabSections
      config={{
        base: agentDetailsConfig(props),
        customFieldsProject: null,
        type: DetailsTabArtifactType.Agent,
      }}
      priorityEditor={ArtifactPriorityEditor}
    />
  );
}

export function agentDetailsConfig({
  collaborators,
  honestSource,
  kind,
  properties,
  source,
}: AgentDetailDetailsInput): DetailsTabConfig["base"] {
  const F = DetailsTabFieldId;
  const L = AGENT_DETAIL_FIELD_LABELS;
  const { format, model, allowedTools, server, maxConcurrency, orchestrates } =
    properties;
  return {
    core: [
      automaticField(F.Collaborators, AGENT_COMPONENT_AUTHORS_LABEL, {
        kind: "custom",
        render: () => <CollaboratorStack singleAsText users={collaborators} />,
      }),
      textField(F.ComponentType, L.type, kindMeta(kind).label),
      automaticField(F.Source, L.source, {
        kind: "custom",
        render: () => (
          <SourceValue honestSource={honestSource} source={source} />
        ),
      }),
      textField(F.Format, L.format, format),
      textField(F.Model, L.model, model),
      chipsField(F.AllowedTools, L.allowedTools, allowedTools),
      textField(
        F.MaxConcurrency,
        L.maxConcurrency,
        typeof maxConcurrency === "number" ? String(maxConcurrency) : undefined
      ),
      chipsField(F.Orchestrates, L.orchestrates, orchestrates),
      textField(F.ServerUrl, L.serverUrl, server?.url),
      textField(F.ServerAuth, L.serverAuth, server?.auth),
      textField(F.ServerHealth, L.serverHealth, server?.health),
    ],
    customFields: [],
    linkRows: [],
    linked: [],
    viewerReasons: {
      "desktop-offline": DETAILS_UNAVAILABLE_LABEL,
      "no-permission": DETAILS_UNAVAILABLE_LABEL,
    },
    saveErrorLabel: INLINE_EDIT_SAVE_ERROR_MESSAGE,
    readOnlyName: (label, reason) => `${label}: ${reason}`,
  };
}

function textField(
  id: string,
  label: string,
  text: string | null | undefined
): DetailsField {
  return automaticField(id, label, { kind: "text", text: text ?? "" });
}

function chipsField(
  id: string,
  label: string,
  items: readonly string[] | undefined
): DetailsField {
  return automaticField(id, label, {
    empty: !items || items.length === 0,
    kind: "custom",
    render: () => (
      <div className="flex flex-wrap gap-1">
        {(items ?? []).map((item) => (
          <Chip className="font-mono" key={item} size="sm" variant="muted">
            {item}
          </Chip>
        ))}
      </div>
    ),
  });
}

function SourceValue({
  honestSource,
  source,
}: {
  honestSource: AgentComponentHonestSource | undefined;
  source: string;
}) {
  const honestSourceEnabled = useFeatureFlagEnabledOptional(
    AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY
  );
  if (honestSourceEnabled && honestSource) {
    if (honestSource.hasProvenance && honestSource.source !== null) {
      return <span className="truncate">{honestSource.source}</span>;
    }
    return (
      <span
        className="truncate text-muted-foreground/50 text-sm"
        title={NO_SOURCE_RECORDED_TITLE}
      >
        None recorded
      </span>
    );
  }
  return <span className="truncate">{source}</span>;
}

export const AGENT_DETAIL_FIELD_LABELS = {
  allowedTools: "Allowed tools",
  format: "Format",
  maxConcurrency: "Max concurrency",
  model: "Model",
  orchestrates: "Orchestrates",
  serverAuth: "Auth",
  serverHealth: "Health",
  serverUrl: "Server URL",
  source: "Source",
  type: "Type",
} as const;
