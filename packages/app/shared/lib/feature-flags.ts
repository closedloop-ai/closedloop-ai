import { AGENTS_BOUNDED_PAGE_DATA_FLAG_KEY } from "@repo/api/src/types/agents-bounded-page-data-flag";
import { AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY } from "@repo/api/src/types/agents-card-attribute-labels-flag";
import { AGENTS_DEFINITION_EMPTY_STATE_FLAG_KEY } from "@repo/api/src/types/agents-definition-empty-state-flag";
import { AGENTS_LOCAL_DATE_WINDOW_FLAG_KEY } from "@repo/api/src/types/agents-local-date-window-flag";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { AGENTS_SOURCE_PROVENANCE_FLAG_KEY } from "@repo/api/src/types/agents-source-provenance-flag";
import { AGENTS_TYPE_TAB_OVERFLOW_FLAG_KEY } from "@repo/api/src/types/agents-type-tab-overflow-flag";
import { AGENTS_VERSION_USAGE_FLAG_KEY } from "@repo/api/src/types/agents-version-usage-flag";
import { ARTIFACT_BULK_ACTION_BAR_FLAG_KEY } from "@repo/api/src/types/artifact-bulk-action-bar-flag";
import { ARTIFACT_STATUS_ROOT_ORDER_FLAG_KEY } from "@repo/api/src/types/artifact-status-root-order-flag";

import { BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY } from "@repo/api/src/types/branch-detail-metric-honesty-flag";

import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY } from "@repo/api/src/types/branch-timeline-cost-fallback-marker-flag";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import { DOCUMENT_COMPONENTS_TAB_FLAG_KEY } from "@repo/api/src/types/document-components-tab-flag";
import { ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY } from "@repo/api/src/types/eligible-branch-navigation-flag";
import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import { HELP_COMPLETE_SURFACE_FLAG_KEY } from "@repo/api/src/types/help-complete-surface-flag";
import { INBOX_DELETE_FLAG_KEY } from "@repo/api/src/types/inbox-delete-flag";
import { INBOX_NAV_FLAG_KEY } from "@repo/api/src/types/inbox-nav-flag";
import { MY_ARTIFACTS_NAV_FLAG_KEY } from "@repo/api/src/types/my-artifacts-nav-flag";
import { ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY } from "@repo/api/src/types/onboarding-sync-improvements-flag";
import { PENSERO_INTEGRATION_FLAG_KEY } from "@repo/api/src/types/pensero-integration-flag";
import { PENSERO_TEAM_IDENTIFIERS_FLAG_KEY } from "@repo/api/src/types/pensero-team-identifiers-flag";
import { PORTABLE_SEARCH_SURFACE_FLAG_KEY } from "@repo/api/src/types/portable-search-surface-flag";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-metric-population-disclosure-flag";
import { SESSION_TIMELINE_RESOLVABLE_REACH_FLAG_KEY } from "@repo/api/src/types/session-timeline-resolvable-reach-flag";
import { SESSION_TRACE_COMPONENT_DRILLDOWN_FLAG_KEY } from "@repo/api/src/types/session-trace-component-drilldown-flag";
import { SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-trace-evidence-disclosure-flag";
import { SESSION_TRACE_TAB_FLAG_KEY } from "@repo/api/src/types/session-trace-tab-flag";
import { SESSIONS_BRANCHES_TAB_TITLES_FLAG_KEY } from "@repo/api/src/types/sessions-branches-tab-titles-flag";
import { TABLE_PAGE_SIZE_LADDER_FLAG_KEY } from "@repo/api/src/types/table-page-size-ladder-flag";
import { TAG_CREATE_COLOR_FLAG_KEY } from "@repo/api/src/types/tag-create-color-flag";
import { TOKEN_CAPITALIZATION_REPORT_FLAG_KEY } from "@repo/api/src/types/token-capitalization-flag";
import { TRACE_COMMENT_SYNC_ABANDONED_FLAG_KEY } from "@repo/api/src/types/trace-comment-sync-abandoned-flag";
import { UNDO_KEYBINDINGS_FLAG_KEY } from "@repo/api/src/types/undo-keybindings-flag";
import { YOUR_TEAMS_NAV_FLAG_KEY } from "@repo/api/src/types/your-teams-nav-flag";
import { ArtifactFlag as ArtifactFlagValue } from "./artifact-flags";

export const ArtifactFlag = ArtifactFlagValue;
export type ArtifactFlag = (typeof ArtifactFlag)[keyof typeof ArtifactFlag];

export const ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY =
  ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY;

export const BRANCHES_COHORT_TRANSPARENCY_FEATURE_FLAG_KEY =
  BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY;

export const SESSION_TRACE_TAB_FEATURE_FLAG_KEY = SESSION_TRACE_TAB_FLAG_KEY;

export const DOCUMENT_COMPONENTS_TAB_FEATURE_FLAG_KEY =
  DOCUMENT_COMPONENTS_TAB_FLAG_KEY;

export const ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY =
  ARTIFACT_BULK_ACTION_BAR_FLAG_KEY;

export const AGENTS_LOCAL_DATE_WINDOW_FEATURE_FLAG_KEY =
  AGENTS_LOCAL_DATE_WINDOW_FLAG_KEY;

export const AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY =
  AGENTS_SOURCE_PROVENANCE_FLAG_KEY;

export const AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY =
  AGENTS_DEFINITION_EMPTY_STATE_FLAG_KEY;

export const ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY =
  "enable-labs-nav-section" as const;

export const MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY =
  "my-tasks-recency-window" as const;

export const SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY =
  "sessions-project-facet" as const;

export const SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY =
  "session-timeline-synthesized-cost" as const;

export const SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY =
  SESSIONS_BRANCHES_TAB_TITLES_FLAG_KEY;

export const AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY =
  AGENTS_TYPE_TAB_OVERFLOW_FLAG_KEY;

export const AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY =
  "agents-surface-honesty" as const;

export const BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY =
  BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY;

export const SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY =
  SESSION_TIMELINE_RESOLVABLE_REACH_FLAG_KEY;

export const AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY =
  AGENTS_BOUNDED_PAGE_DATA_FLAG_KEY;

export const BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY =
  BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY;

export const SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY =
  SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY;

export const AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY =
  AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY;

export const AGENTS_NAV_FEATURE_FLAG_KEY = AGENTS_NAV_FLAG_KEY;

export const SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY =
  SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY;

export const PENSERO_INTEGRATION_FEATURE_FLAG_KEY =
  PENSERO_INTEGRATION_FLAG_KEY;

export const PENSERO_TEAM_IDENTIFIERS_FEATURE_FLAG_KEY =
  PENSERO_TEAM_IDENTIFIERS_FLAG_KEY;

export const TAG_CREATE_COLOR_FEATURE_FLAG_KEY = TAG_CREATE_COLOR_FLAG_KEY;

export const DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY =
  "document-editor-stable-loading-region" as const;

export const FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY =
  "failed-session-status-icon" as const;

export const SESSIONS_SAVED_VIEW_HIDDEN_CARDS_AXIS_FEATURE_FLAG_KEY =
  "sessions-saved-view-hidden-cards-axis" as const;

export const ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY =
  "artifact-table-displayed-session-status" as const;

export const GROUPED_SECTION_PAGING_FEATURE_FLAG_KEY =
  "grouped-section-paging" as const;

export const TOKEN_TREND_WINDOW_DISCLOSURE_FEATURE_FLAG_KEY =
  "token-trend-window-disclosure" as const;

export const TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY =
  TABLE_PAGE_SIZE_LADDER_FLAG_KEY;

export const ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY =
  "org-scoped-table-view-state" as const;

export const ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY =
  ARTIFACT_STATUS_ROOT_ORDER_FLAG_KEY;

export const HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY =
  HELP_COMPLETE_SURFACE_FLAG_KEY;

export const PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY =
  PORTABLE_SEARCH_SURFACE_FLAG_KEY;

export const UNDO_KEYBINDINGS_FEATURE_FLAG_KEY = UNDO_KEYBINDINGS_FLAG_KEY;

export const TRACE_COMMENT_SYNC_ABANDONED_FEATURE_FLAG_KEY =
  TRACE_COMMENT_SYNC_ABANDONED_FLAG_KEY;

export const GOOGLE_DRIVE_FEATURE_FLAG_KEY = "google-drive" as const;

export const AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY =
  AGENTS_VERSION_USAGE_FLAG_KEY;

export const ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY =
  "artifact-list-summary" as const;

export const LOST_WORK_NAV_FEATURE_FLAG_KEY = "lost-work-nav" as const;

export const TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY =
  "tokenops-waste-nav" as const;

export const TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY =
  TOKEN_CAPITALIZATION_REPORT_FLAG_KEY;

export const GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY =
  GROK_SESSION_COLLECTION_FLAG_KEY;

export const YOUR_TEAMS_NAV_FEATURE_FLAG_KEY = YOUR_TEAMS_NAV_FLAG_KEY;

export const INBOX_NAV_FEATURE_FLAG_KEY = INBOX_NAV_FLAG_KEY;

export const INBOX_DELETE_FEATURE_FLAG_KEY = INBOX_DELETE_FLAG_KEY;

export const MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY = MY_ARTIFACTS_NAV_FLAG_KEY;

/**
 * ISS-14953: gates onboarding's failed-sync state on both shells. The rationale
 * lives at the canonical {@link ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY}.
 */
export const ONBOARDING_SYNC_IMPROVEMENTS_FEATURE_FLAG_KEY =
  ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY;

export const SESSION_TRACE_COMPONENT_DRILLDOWN_FEATURE_FLAG_KEY =
  SESSION_TRACE_COMPONENT_DRILLDOWN_FLAG_KEY;
