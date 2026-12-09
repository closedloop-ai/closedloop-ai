"use client";

import {
  ArtifactStatusReadOnlyReason,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";
import {
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { observedPullRequestState } from "@repo/api/src/types/branch-associated-pull-request";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import type { BranchCollaborators } from "@repo/api/src/types/branch-identity";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { collaboratorPeopleFromSource } from "@repo/app/shared/components/collaborators";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import {
  CellText,
  LinkPillCell,
  PartialValueCell,
  personValue,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import {
  type DetailsConfig,
  type DetailsField,
  DetailsFieldId,
  type DetailsFieldValue,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { PullRequestDetailsCell } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-cells";
import {
  DetailsTabArtifactType,
  shippedDetailsTabConfig,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { formatUtcDateForInput } from "@repo/app/shared/lib/date-utils";
import {
  automaticField,
  copyField,
  countField,
  dateTimeField,
  notYetWritableField,
} from "@repo/app/shared/lib/details-field-constructors";
import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { formatCostPreciseOrDash } from "@repo/app/shared/lib/format-utils";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import type { PreferredLoc } from "@repo/app/shared/lib/sessions-timeline/preferred-loc";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import type { QueryClient } from "@tanstack/react-query";
import { useBranchesQueryContextOptional } from "../data-source/provider";
import { useBranchShellCollaborators } from "../hooks/use-branch-shell-collaborators";
import {
  type BranchDetailPerDollar,
  resolveBranchDetailPerDollar,
} from "../lib/branch-detail-per-dollar";
import {
  type DisplayableBranchMetricValue,
  displayableBranchMetricValue,
} from "../lib/branch-metric-value";
import { isGithubPrUrl } from "../lib/branch-pr-url";
import {
  deriveLifecycleBadge,
  type LifecycleBadge,
} from "../lib/merge-status-derivation";
import {
  BranchChecksStatusValue,
  hasBranchChecksStatusValue,
} from "./branch-checks-status-value";
import { BranchLinkedArtifactGroupsScope } from "./branch-linked-artifact-groups-scope";
import { BranchShellCustomFieldRows } from "./branch-shell-details-custom-fields";
import { automaticTextField } from "./branch-shell-details-fields";
import {
  branchPriorityRow,
  branchProjectRow,
  branchTagsRow,
} from "./branch-shell-details-write-rows";
import { BranchUnavailableValue } from "./branch-unavailable-value";
import { LifecycleBadgeChip } from "./detail/branch-pr-status-panel";

export const unavailableLabel = DETAILS_UNAVAILABLE_LABEL;
export const incompleteLabel = "Incomplete";

type BranchShellDetailsProps = {
  detail: BranchPageDetail;
  getArtifactHref?: (slug: string) => string | null;
  getSessionHref?: (sessionArtifactId: string) => string;
  loc?: PreferredLoc;
};

export function BranchShellDetails(props: BranchShellDetailsProps) {
  const { collaborators } = useBranchShellCollaborators(props.detail.id);
  const { queryClient } = useBranchesQueryContextOptional();
  return (
    <BranchShellCustomFieldRows detail={props.detail}>
      {(customFieldRows) => (
        <BranchLinkedArtifactGroupsScope hosts={props}>
          {(linked, linkedFailed) => (
            <DetailsTabSections
              config={shippedDetailsTabConfig(
                DetailsTabArtifactType.Branch,
                branchShellDetailsConfig(
                  props,
                  collaborators,
                  customFieldRows,
                  linked,
                  linkedFailed,
                  queryClient ?? undefined
                )
              )}
              priorityEditor={ArtifactPriorityEditor}
            />
          )}
        </BranchLinkedArtifactGroupsScope>
      )}
    </BranchShellCustomFieldRows>
  );
}

export function branchShellDetailsConfig(
  props: BranchShellDetailsProps,
  collaborators: BranchCollaborators,
  customFieldRows: readonly DetailsField[] = [],
  linked: readonly LinkedArtifactTableGroup[] = [],
  linkedFailed = false,
  queryClient?: QueryClient
): DetailsConfig {
  const { detail } = props;
  const field = DetailsFieldId;
  const collaboratorList = collaboratorPeopleFromSource(collaborators);
  const people: DetailsFieldValue = {
    kind: "people",
    people: collaboratorList,
    availability: collaborators.availability,
  };
  const cost = resolveAttributedBranchCost(detail);
  const perDollar = resolveBranchDetailPerDollar(detail.canonicalMetrics, {
    penseroPointsEnabled: false,
    populationMatched: false,
  });
  const locPerDollar = displayableBranchMetricValue(perDollar.result);

  return {
    core: [
      automaticField(field.Name, "Name", {
        kind: "text",
        mono: true,
        text: detail.branchName,
      }),
      copyField(field.Slug, "Slug", detail.slug),
      notYetWritableField(field.Owner, "Owner", personValue(detail.assignee)),
      automaticField(field.Collaborators, "Collaborators", people),
      automaticField(field.Status, "Status", {
        kind: "status",
        reason: ArtifactStatusReadOnlyReason.ProviderDerived,
        view: artifactStatusView(
          detail.artifactId ?? detail.id,
          ArtifactStatusVocabulary.Branch,
          detail.status
        ),
      }),
      ...branchPriorityRow(detail),
      notYetWritableField(field.DueDate, "Due date", {
        kind: "date",
        date: detail.dueDate ? formatUtcDateForInput(detail.dueDate) : null,
      }),
      dateTimeField(field.CreatedAt, "Created at", detail.createdAt),
      automaticField(
        field.CreatedBy,
        "Created by",
        personValue(detail.createdBy)
      ),
      dateTimeField(field.Updated, "Updated at", detail.updatedAt),
      ...branchProjectRow(detail),
      parentField(props),
      ...branchTagsRow(detail, queryClient),
      automaticTextField(
        field.Repository,
        "Repository",
        detail.repoFullName,
        true
      ),
      pullRequestField(detail),
      automaticField(field.ChecksStatus, "Checks status", {
        kind: "custom",
        empty: !hasBranchChecksStatusValue(detail),
        render: () => (
          <CellText>
            <BranchChecksStatusValue
              checksPassed={detail.checksPassed}
              checksStatus={detail.checksStatus}
              checksTotal={detail.checksTotal}
            />
          </CellText>
        ),
      }),
      changesField(props),
      countField(
        field.CommitCount,
        "Commit count",
        detail.commits.length,
        COMMIT_NOUN
      ),
      automaticTextField(
        field.Cost,
        "Estimated cost",
        cost == null ? "" : formatCostPreciseOrDash(cost)
      ),
      locPerDollarField(perDollar, locPerDollar),
    ],
    customFields: customFieldRows,
    linkRows: [],
    linked,
    ...(linkedFailed ? { linkedUnavailable: unavailableLabel } : {}),
    viewerReasons: {
      "desktop-offline": unavailableLabel,
      "no-permission": unavailableLabel,
    },
    saveErrorLabel: INLINE_EDIT_SAVE_ERROR_MESSAGE,
    readOnlyName: (label, reason) => `${label}: ${reason}`,
  };
}

function pullRequestField(
  detail: BranchPageDetail
): DetailsField<DetailsFieldId> {
  const selected = detail.selectedPullRequest;
  const number = selected?.number ?? detail.prNumber;
  const columns =
    !selected || detail.prNumber === selected.number ? detail : null;
  const url = selected?.url ?? columns?.prUrl ?? null;
  const title = selected?.title ?? columns?.prTitle ?? "";
  return automaticField(DetailsFieldId.PullRequests, "Pull Request", {
    kind: "custom",
    empty: number == null,
    render: () =>
      number == null ? (
        <GridEmptyValue />
      ) : (
        <PullRequestDetailsCell
          pullRequest={{
            href: isGithubPrUrl(url) ? url : null,
            number,
            state: (
              <span className="inline-flex items-center gap-1">
                {pullRequestLifecycleBadges(detail).map((badge) => (
                  <LifecycleBadgeChip badge={badge} key={badge.label} />
                ))}
              </span>
            ),
            title,
          }}
        />
      ),
  });
}

function pullRequestLifecycleBadges(
  detail: BranchPageDetail
): LifecycleBadge[] {
  const selected = detail.selectedPullRequest;
  const prState = selected
    ? observedPullRequestState(selected)
    : detail.prState;
  const draft = deriveLifecycleBadge({
    persisted: { prState: null, status: BranchStatus.Draft },
  });
  if (selected?.isDraft && prState === GitHubPRState.Open) {
    return [draft];
  }
  const state = deriveLifecycleBadge({ persisted: { prState, status: null } });
  return selected?.isDraft ? [state, draft] : [state];
}

function parentField(
  props: BranchShellDetailsProps
): DetailsField<DetailsFieldId> {
  const { parent } = props.detail;
  return automaticField(DetailsFieldId.Parent, "Parent", {
    kind: "custom",
    empty: !parent,
    render: () =>
      parent ? (
        <LinkPillCell
          item={{
            href: parent.slug
              ? (props.getArtifactHref?.(parent.slug) ?? null)
              : null,
            label: parent.slug ?? parent.name,
          }}
        />
      ) : (
        <GridEmptyValue />
      ),
  });
}

function changesField(
  props: BranchShellDetailsProps
): DetailsField<DetailsFieldId> {
  const { detail, loc } = props;
  const additions = loc ? loc.additions : detail.additions;
  const deletions = loc ? loc.deletions : detail.deletions;
  if (additions == null || deletions == null) {
    return automaticField(DetailsFieldId.Changes, "Changes", {
      kind: "custom",
      empty: false,
      render: () => <BranchUnavailableValue />,
    });
  }
  return automaticField(DetailsFieldId.Changes, "Changes", {
    additions,
    deletions,
    kind: "changes",
  });
}

function locPerDollarField(
  perDollar: BranchDetailPerDollar,
  locPerDollar: DisplayableBranchMetricValue | null
): DetailsField<DetailsFieldId> {
  const row: Pick<DetailsField<DetailsFieldId>, "label"> = {
    label:
      LOC_METRIC_DEFINITION[LocMetricDefinitionId.BranchDetailPublicationLoc]
        .canonicalLabel,
  };
  const text = locPerDollar ? perDollar.format(locPerDollar.value) : "";
  const disclosure = locPerDollar?.partial
    ? locPerDollar.disclosure
    : undefined;
  const value: DetailsFieldValue = disclosure
    ? {
        kind: "custom",
        render: () => (
          <PartialValueCell
            disclosure={disclosure}
            mono
            row={row}
            text={text}
          />
        ),
      }
    : { kind: "text", mono: true, text };
  return {
    ...automaticField(DetailsFieldId.LocPerDollar, row.label, value),
    ...row,
  };
}

const COMMIT_NOUN: CountNoun = { one: "commit", other: "commits" };
