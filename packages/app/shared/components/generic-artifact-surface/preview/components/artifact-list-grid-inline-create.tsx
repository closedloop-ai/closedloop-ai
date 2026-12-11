"use client";

import type { ProductGridTableV2Props } from "@repo/app/shared/components/product-grid-table-v2";
import { TableInlineCreateRow } from "@repo/design-system/components/ui/table-inline-create-row";
import type { GenericArtifact } from "../fixtures";
import type { ArtifactListShellController } from "./artifact-list-shell-content";

type InlineCreateGridProps = Pick<
  ProductGridTableV2Props<GenericArtifact>,
  "renderAfterGroup" | "renderAfterItem" | "renderAfterRows"
>;

export function artifactListGridInlineCreate(
  controller: ArtifactListShellController,
  gridTemplateColumns: string
): InlineCreateGridProps {
  const {
    createInlineArtifact,
    groupBy,
    inlineCreate,
    inlineDraftContext,
    setInlineDraftContext,
  } = controller;
  return {
    renderAfterGroup: inlineCreate?.enabled
      ? (group) => (
          <TableInlineCreateRow
            active={
              inlineDraftContext?.groupKey === group.key &&
              !inlineDraftContext.afterArtifactId
            }
            gridTemplateColumns={gridTemplateColumns}
            label={inlineCreate.label ?? "Add artifact"}
            onActivate={
              inlineCreate.onActivate ??
              (() => setInlineDraftContext({ groupKey: group.key }))
            }
            onCancel={() => setInlineDraftContext(null)}
            onCommit={(title) => createInlineArtifact(title, group.key)}
          />
        )
      : undefined,
    renderAfterItem: inlineCreate?.enabled
      ? (artifact) =>
          inlineDraftContext?.afterArtifactId === artifact.id ? (
            <TableInlineCreateRow
              active
              gridTemplateColumns={gridTemplateColumns}
              label={inlineCreate.label ?? "Add artifact"}
              onActivate={() => undefined}
              onCancel={() => setInlineDraftContext(null)}
              onCommit={(title) =>
                createInlineArtifact(
                  title,
                  inlineDraftContext.groupKey,
                  artifact.id
                )
              }
            />
          ) : null
      : undefined,
    renderAfterRows:
      inlineCreate?.enabled && groupBy === "none" ? (
        <TableInlineCreateRow
          active={
            inlineDraftContext !== null && !inlineDraftContext.afterArtifactId
          }
          gridTemplateColumns={gridTemplateColumns}
          label={inlineCreate.label ?? "Add artifact"}
          onActivate={
            inlineCreate.onActivate ?? (() => setInlineDraftContext({}))
          }
          onCancel={() => setInlineDraftContext(null)}
          onCommit={createInlineArtifact}
        />
      ) : undefined,
  };
}
