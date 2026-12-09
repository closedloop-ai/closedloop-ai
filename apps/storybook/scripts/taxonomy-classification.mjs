export const DS_COMPOSITE_DOMAIN = {
  "comment-thread": "Documents",
  "comment-composer": "Documents",
  "comment-action-menu": "Documents",
  "comment-thread-action-footer": "Documents",
  "feed-rail": "Documents",
  "inline-edit-editor-shell": "Documents",
};

const DS_OVERLAYS_CORE = new Set([
  "dialog",
  "drawer",
  "sheet",
  "popover",
  "tooltip",
  "dropdown-menu",
  "context-menu",
  "alert-dialog",
  "info-hint",
  "grid-table-v2-tooltip",
]);
const DS_INPUTS_VIA_OVERLAY = new Set([
  "date-picker-popover",
  "filter-popover",
  "user-select-popover",
  "command",
]);
const DS_CHARTS = new Set([
  "chart",
  "category-bar-chart",
  "donut-chart",
  "donut-slice-textures",
  "time-series-area-chart",
  "sparkline",
  "segmented-bar",
  "ranked-bar",
  "graph",
  "activity-heatmap",
  "analytics-range-toggle",
]);
const DS_ACTIONS = new Set(["button", "copy-button", "favorite-button"]);
const DS_INPUTS = new Set([
  "input",
  "textarea",
  "checkbox",
  "checkbox-tree",
  "radio-group",
  "switch",
  "select",
  "calendar",
  "form",
  "label",
  "filter-chip",
  "filter-range-submenu",
  "active-filters-bar",
  "toggle",
  "toggle-group",
]);
const DS_FEEDBACK = new Set([
  "priority-badge",
  "priority-icon",
  "status-icon",
  "status-icon-primitives",
  "status-percentage-icon",
  "status-badge",
  "tone-label",
  "inline-edit-feedback",
  "alert",
  "empty",
  "empty-state",
  "skeleton",
  "progress",
  "sonner",
  "status-metadata-section",
]);
const DS_LAYOUT = new Set([
  "card",
  "collapsible",
  "collapsible-section",
  "resizable",
  "scroll-area",
  "section",
  "kanban-board",
  "separator",
]);
const DS_NAVIGATION = new Set([
  "breadcrumb",
  "mode-toggle",
  "theme-submenu",
  "tabs",
  "underline-tabs",
  "navigation-menu",
  "sidebar",
  "sidebar-collapsible-section",
  "sidebar-count-badge",
]);
const DS_CONTENT = new Set([
  "code-block",
  "markdown-content",
  "unified-diff",
  "brand-icons",
]);
const DS_DATA_DISPLAY = new Set([
  "avatar",
  "drag-preview-chip",
  "person-avatar",
  "badge",
  "chip",
  "count-cell",
  "mono-id-cell",
  "inline-date-cell",
  "inline-name-cell",
  "inline-reference-cell",
  "inline-scalar-cell",
  "inline-select-cell",
  "inline-tag-cell",
  "metadata-panel",
  "metric-card",
  "metric-card-lane",
  "data-table",
  "group-section-header",
  "grid-interaction-contract",
  "grid-row-drag-handle",
  "grid-table-v2-leading-rail",
  "sortable-subtree",
  "move-between-sections-icon",
  "section-header",
  "sortable-column-header",
]);

export const DS_SINGLE_ELEMENT_OVERRIDE = new Set([
  "alert-dialog",
  "calendar",

  "checkbox-tree",
  "command",
  "copy-button",

  "drag-preview-chip",
  "empty-state",
  "favorite-button",
  "filter-chip",
  "form",
  "grid-table-v2-tooltip",
  "grid-row-drag-handle",
  "grid-table-v2-leading-rail",
  "info-hint",
  "ranked-bar",
  "section",
  "sortable-column-header",
  "status-badge",
  "toggle-group",
  "underline-tabs",
]);

export function designSystemGroup(id) {
  if (DS_COMPOSITE_DOMAIN[id]) {
    return { kind: "domain", group: DS_COMPOSITE_DOMAIN[id] };
  }
  if (DS_INPUTS_VIA_OVERLAY.has(id)) {
    return { kind: "element", group: "Inputs" };
  }
  if (DS_OVERLAYS_CORE.has(id)) {
    return { kind: "element", group: "Overlays" };
  }

  if (id.split("-").includes("table")) {
    return { kind: "element", group: "Data Display/Tables" };
  }
  if (DS_CHARTS.has(id)) {
    return { kind: "element", group: "Charts" };
  }
  if (DS_ACTIONS.has(id)) {
    return { kind: "element", group: "Actions" };
  }
  if (DS_INPUTS.has(id)) {
    return { kind: "element", group: "Inputs" };
  }
  if (DS_FEEDBACK.has(id)) {
    return { kind: "element", group: "Feedback & Status" };
  }
  if (DS_LAYOUT.has(id)) {
    return { kind: "element", group: "Layout" };
  }
  if (DS_NAVIGATION.has(id)) {
    return { kind: "element", group: "Navigation" };
  }
  if (DS_CONTENT.has(id)) {
    return { kind: "element", group: "Content" };
  }
  if (DS_DATA_DISPLAY.has(id)) {
    return { kind: "element", group: "Data Display" };
  }
  return null;
}

export const APP_CORE_RECLASSIFY_PATTERN =
  /panel|surface|summary-cards|trace|timeline|breakdown|waterfall|properties$|comments-rail|design-preview|^viewport-tooltip$/;
export const APP_CORE_RECLASSIFY_LINES = 150;

export const APP_CORE_PRIMITIVE_ELEMENT_KIND = {
  "session-branches-row": "Data Display",
  "session-comments-rail": "Data Display",
  "session-loc-per-dollar-property": "Data Display",
  "session-output-diff": "Content",
  "session-pull-requests-row": "Data Display",
  "session-group-icons": "Data Display",
  "session-provenance-chip": "Feedback & Status",
  "branch-cell-primitives": "Data Display/Tables",
  "branch-provider-availability": "Feedback & Status",

  "static-cells": "Data Display/Tables",
  "tags-cell": "Data Display/Tables",
  "session-status-icon": "Feedback & Status",
  "overview-metric": "Data Display",
  "session-limits-detail": "Data Display",
  "artifact-status": "Feedback & Status",
  "feature-flag-pending": "Feedback & Status",
  "metric-card-snapshot-notice": "Feedback & Status",
  "tag-color-picker": "Inputs",
};

export const FEATURE_TO_DOMAIN = {
  shared: "App Shell",
  shell: "App Shell",
};

export const DOMAIN_TITLE_OVERRIDES = {
  "api-keys": "API Keys",
  "custom-fields": "Custom Fields",
  github: "GitHub",
  google: "Google",
  "my-tasks": "My Tasks",
  "session-limits": "Session Limits",
};

export const DOMAIN_OVERRIDE_BY_ID = {
  "cost-metric-card": ["Insights"],
  "active-runs-panel": ["Agents", "General"],
  "tag-chip": ["Tags"],
  "timeline-axis": ["Agents", "Detail"],
  "trace-event-row": ["Agents", "Detail"],
  "trace-harness-tags": ["Agents", "Detail"],
  "trace-markdown": ["Agents", "Detail"],
  "trace-message-body": ["Agents", "Detail"],
  "trace-subagent": ["Agents", "Detail"],
  "trace-tool-row-detail": ["Agents", "Detail"],
  "event-dot-rail": ["Branches"],
  "merged-trace": ["Branches"],
  "pr-activity-timeline": ["Branches"],
  "trace-actor-avatar": ["Branches"],
};

export const LABEL_OVERRIDE_BY_ID = {
  "my-tasks-pagination-footer-locked": "My Tasks Pagination Footer",
  "session-detail-trace": "Session Trace",
  "session-transcript-download": "Session Transcript Panel",
  "timeline-axis": "Session Timeline Axis",
  "trace-subagent": "Session Trace Subagent",
  "trace-tool-row-detail": "Session Trace Tool Row Detail",
  "event-dot-rail": "Branch Event Dot Rail",
  "merged-trace": "Branch Merged Trace",
  "pr-activity-timeline": "Branch PR Activity Timeline",
  "trace-actor-avatar": "Branch Trace Actor Avatar",
  "timeline-panel": "Branch Sessions Timeline Panel",
};

export const V2_PLACEMENT_BY_ID = {
  "session-mesh-impact-row": { level: "Composites", path: ["Dashboard"] },
  "github-issue-metadata": {
    level: "Composites",
    path: ["Artifacts", "Issues", "Issue Detail"],
  },
  "github-sync-settings": {
    level: "Composites",
    path: ["Workspace Menu", "Settings", "Plugins"],
  },
  "github-sync-source": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },
  "github-sync-conflict": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },
  "github-sync-comment-destination": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },
  "github-sync-pull-requests": {
    level: "Composites",
    path: ["Artifacts", "Issues", "Issue Detail"],
  },

  "project-artifact-list": {
    level: "Composites",
    path: ["Your Teams", "Project Detail"],
  },
  "project-artifact-list-columns": {
    level: "Composites",
    path: ["Your Teams", "Project Detail"],
  },
  "project-artifact-summary": {
    level: "Composites",
    path: ["Your Teams", "Project Detail"],
  },
  "team-modal": { level: "Composites", path: ["Your Teams"] },

  "inbox-list-pane": { level: "Composites", path: ["Inbox", "Inbox"] },

  "inbox-reason-badge": { level: "Composites", path: ["Inbox", "Inbox"] },

  "my-tasks-pagination-footer-locked": {
    level: "Composites",
    path: ["Labs", "My Tasks"],
  },
  "sidebar-teams": { level: "Composites", path: ["Your Teams"] },
  "agent-invocations-grid": {
    level: "Composites",
    path: ["Labs", "Agents", "Agent Detail"],
  },
  "documents-view": { level: "Composites", path: ["Shared", "Artifact List"] },

  "matching-total-card": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },
  // ISS-14615: the session cost card every artifact list's summary row shares.
  "session-cost-card": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },

  "inline-reference-cell": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },
  "inline-tag-cell": { level: "Composites", path: ["Shared", "Artifact List"] },

  "table-toolbar-popover": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },
  "artifact-board": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },

  "artifact-list-empty-state": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },

  "artifact-creation-dialog": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },
  "creation-field-pill": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },
  "artifact-type-picker": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },

  "issue-creation-dialog": {
    level: "Composites",
    path: ["Artifacts", "Issues", "Issues List"],
  },
  "document-creation-dialog": {
    level: "Composites",
    path: ["Artifacts", "Documents", "Documents List"],
  },
  "project-artifact-board": {
    level: "Composites",
    path: ["Your Teams", "Project Detail"],
  },

  "prototype-scenario-panel": {
    level: "Composites",
    path: ["Shared", "Prototype Tools"],
  },

  "activity-card": { level: "Composites", path: ["Shared", "Activity"] },
  "activity-comment-card": {
    level: "Composites",
    path: ["Shared", "Activity"],
  },
  "activity-timeline": { level: "Composites", path: ["Shared", "Activity"] },

  "activity-brief": {
    level: "Composites",
    path: ["Artifacts", "Issues", "Issue Detail"],
  },

  "document-detail-header": {
    level: "Composites",
    path: ["Artifacts", "Documents", "Document Detail"],
  },

  "mention-suggestion-list": {
    level: "Composites",
    path: ["Shared", "Activity"],
  },

  "directory-scope-list": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },

  "directory-scope-list-with-add": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },

  "artifact-tab": { level: "Composites", path: ["Shared", "Artifact Detail"] },
  "comments-pane": { level: "Composites", path: ["Shared", "Artifact Detail"] },
  "comments-pane-reactions": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },
  "details-design-preview-host": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },
  "linked-artifact-groups-table": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },

  "tag-picker-applied-rows": {
    level: "Composites",
    path: ["Shared", "Artifact Detail"],
  },

  "bulk-tag-picker": { level: "Composites", path: ["Shared", "Artifact List"] },

  "session-tags-cell": {
    level: "Composites",
    path: ["Artifacts", "Sessions", "Sessions List"],
  },

  "inline-name-cell": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },

  "artifact-owner-editor": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },
  "project-select-popover": {
    level: "Composites",
    path: ["Shared", "Artifact List"],
  },

  "session-upload-state-badge": {
    level: "Composites",
    path: ["Artifacts", "Sessions"],
  },

  "session-share-review-sheet": {
    level: "Composites",
    path: ["Artifacts", "Sessions"],
  },

  "session-share-entry-point": {
    level: "Composites",
    path: ["Artifacts", "Sessions"],
  },

  "session-share-audience-indicator": {
    level: "Composites",
    path: ["Artifacts", "Sessions"],
  },
  "session-inline-rename": {
    level: "Composites",
    path: ["Artifacts", "Sessions", "Sessions List"],
  },
  "session-trace-chart": {
    level: "Composites",
    path: ["Artifacts", "Sessions", "Session Detail"],
  },
  "session-trace-inspector": {
    level: "Composites",
    path: ["Artifacts", "Sessions", "Session Detail"],
  },
  "session-trace-toolbar": {
    level: "Composites",
    path: ["Artifacts", "Sessions", "Session Detail"],
  },
  "session-transcript-download": {
    level: "Composites",
    path: ["Artifacts", "Sessions", "Session Detail"],
  },
  "timeline-panel": {
    level: "Composites",
    path: ["Artifacts", "Branches", "Branch Detail"],
  },
  // ISS-14517: a GitHub comment's own provenance on the Branch comments pane.
  "branch-github-comment-provenance": {
    level: "Composites",
    path: ["Artifacts", "Branches", "Branch Detail"],
  },

  "timeline-peak-bucket-fact": { level: "Composites", path: ["Artifacts"] },

  "session-cost": { level: "Composites", path: ["Artifacts"] },
  "dashboard-scope-control": { level: "Composites", path: ["Dashboard"] },

  "data-sync-policy-choice": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },
  "data-sync-level-card": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },

  "data-sync-policy-summary": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },

  "session-share-exception-list": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },

  "device-data-policy": {
    level: "Composites",
    path: ["Shared", "Data Sync"],
  },

  "setup-gate-steps": { level: "Composites", path: ["Onboarding"] },

  "desktop-availability-notify-form": {
    level: "Composites",
    path: ["Onboarding"],
  },

  "guided-onboarding-directory-step": {
    level: "Composites",
    path: ["Onboarding"],
  },

  "policy-status-indicator": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "deletion-scope-review": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "deletion-request-tracker": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "deletion-entry-point": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "uploads-pause-control": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "data-controls-scope-editor": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "upload-queue-view": {
    level: "Composites",
    path: ["Shared", "Data Controls"],
  },

  "artifact-detail-shell": {
    level: "Patterns",
    path: ["Shared", "Artifact Detail"],
  },
  "branch-artifact-shell": {
    level: "Patterns",
    path: ["Artifacts", "Branches", "Branch Detail"],
  },
  "session-artifact-shell": {
    level: "Patterns",
    path: ["Artifacts", "Sessions", "Session Detail"],
  },
};

export const SURFACE_OVERRIDE_BY_ID = {
  "issues-index-view": ["Issues", "Listing"],
  "session-transcript-panel": ["Sessions", "Session Transcript Panel"],
  "branch-comments-workspace": ["Branches", "Comments Workspace"],
  "agent-detail": ["Agents", "Agent Detail"],
  "branch-detail-page": ["Branches", "Branch Detail Page"],

  "agent-session-shell-view": ["Sessions", "Agent Session Shell View"],
  "agent-session-detail-view": ["Sessions", "Session Detail"],
  "session-detail-view": ["Sessions", "Session Detail (Desktop Shell)"],

  "sessions-list-surface-v2": ["Sessions", "Listing"],

  "branch-shell-view": ["Branches", "Branch Shell View"],
};

export function resolveAgentsPackageDomain(sourcePath) {
  if (sourcePath.includes("/components/sessions/")) {
    return ["Sessions"];
  }
  if (sourcePath.includes("/components/detail/")) {
    return ["Agents", "Detail"];
  }
  if (sourcePath.includes("/components/workspace/")) {
    return ["Agents", "Workspace"];
  }
  return ["Agents", "General"];
}

export function domainForFeature(feature) {
  if (FEATURE_TO_DOMAIN[feature]) {
    return FEATURE_TO_DOMAIN[feature];
  }
  if (DOMAIN_TITLE_OVERRIDES[feature]) {
    return DOMAIN_TITLE_OVERRIDES[feature];
  }
  return feature
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export const DESKTOP_DOMAIN = "Desktop Shell";
