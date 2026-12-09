import type { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { parsePath } from "@repo/navigation/href-store";
import type { TopbarBreadcrumb } from "../components/layout/Topbar";
import { DETAIL_FALLBACK_LABELS } from "../components/route-fallbacks";
import { detailTitleKey } from "./detail-title-context";
import { NAV_SECTION_LABELS, navEntryFor, navSectionFor } from "./nav-config";
import { hrefForNavId, matchRoute, NavId } from "./route-table";

export function activeDetailTitleKey(
  detailSessionId: string | null,
  detailBranchId: string | null,
  detailAgentSlug: string | null,
  detailDocumentSlug?: string | null
): string | null {
  if (detailSessionId) {
    return detailTitleKey("session", detailSessionId);
  }
  if (detailBranchId) {
    return detailTitleKey("branch", detailBranchId);
  }
  if (detailDocumentSlug) {
    return detailTitleKey("document", detailDocumentSlug);
  }
  if (detailAgentSlug) {
    return `agent:${detailAgentSlug}`;
  }
  return null;
}

export function sessionsBreadcrumbHref(sessionBackHref: string): string {
  const match = matchRoute(parsePath(sessionBackHref));
  return match?.kind === "nav" && match.navId === NavId.Sessions
    ? sessionBackHref
    : hrefForNavId(NavId.Sessions);
}

export function buildBreadcrumbs({
  fromInbox = false,
  ...args
}: BreadcrumbArgs & {
  fromInbox?: boolean;
}): TopbarBreadcrumb[] {
  const crumbs = routeBreadcrumbs(args);
  const isDetail = Boolean(
    args.detailSessionId || args.detailBranchId || args.detailDocumentSlug
  );
  const title = crumbs.at(-1);
  if (fromInbox && isDetail && title && crumbs.length > 1) {
    return [
      {
        label: navEntryFor(NavId.Inbox)?.label ?? "Inbox",
        href: hrefForNavId(NavId.Inbox),
      },
      title,
    ];
  }
  return crumbs;
}

function routeBreadcrumbs({
  projectContext,
  detailSessionId,
  detailBranchId,
  detailAgentSlug,
  detailDocumentSlug,
  documentsListHref,
  documentListNavId = NavId.Documents,
  detailAncestors = [],
  detailTitle,
  detailTitleSettled,
  navId,
  sessionsListHref,
  branchBackHref,
  branchBackLabel,
  agentsListHref,
}: BreadcrumbArgs): TopbarBreadcrumb[] {
  if (projectContext) {
    const parent = {
      label: "Projects",
      href: `/teams/${projectContext.teamId}/projects`,
    };
    if (projectContext.archived) {
      return [parent, { label: "Archived" }];
    }
    return [{ label: parent.label }];
  }
  if (detailSessionId) {
    return detailCrumbs({
      detailTitle,
      detailTitleSettled,
      parent: {
        label: navEntryFor(NavId.Sessions)?.label ?? "Sessions",
        href: sessionsListHref,
      },
      pendingLabel: DETAIL_FALLBACK_LABELS.session,
      placeholderLabel: "Session",
    });
  }
  if (detailBranchId) {
    return detailCrumbs({
      detailTitle,
      detailTitleSettled,
      parent: { label: branchBackLabel, href: branchBackHref },
      pendingLabel: DETAIL_FALLBACK_LABELS.branch,
      placeholderLabel: BRANCH_DETAIL_PLACEHOLDER_LABEL,
    });
  }
  if (detailDocumentSlug) {
    return detailCrumbs({
      detailTitle,
      detailTitleSettled,
      parent: {
        label: navEntryFor(documentListNavId)?.label ?? "Documents",
        href: documentsListHref ?? hrefForNavId(documentListNavId),
      },
      pendingLabel: "Loading document",
      placeholderLabel: "Document",
      ancestors: detailAncestors,
    });
  }
  if (detailAgentSlug) {
    return detailCrumbs({
      detailTitle,
      detailTitleSettled,
      parent: {
        label: navEntryFor(NavId.Agents)?.label ?? "Agents",
        href: agentsListHref,
      },
      pendingLabel: DETAIL_FALLBACK_LABELS.agent,
      placeholderLabel: "Component",
    });
  }
  const entry = navEntryFor(navId);
  const section = navSectionFor(navId);
  const sectionLabel = section ? NAV_SECTION_LABELS[section] : null;
  const crumbs: TopbarBreadcrumb[] = [];
  if (sectionLabel) {
    crumbs.push({ label: sectionLabel });
  }
  crumbs.push({ label: entry?.label ?? navId });
  return crumbs;
}

function detailCrumbs({
  detailTitle,
  detailTitleSettled,
  parent,
  pendingLabel,
  placeholderLabel,
  ancestors = [],
}: {
  detailTitle: string | null;
  detailTitleSettled: boolean;
  parent: TopbarBreadcrumb;
  pendingLabel: string;
  placeholderLabel: string;
  ancestors?: readonly TopbarBreadcrumb[];
}): TopbarBreadcrumb[] {
  if (detailTitle) {
    return [parent, ...ancestors, { label: detailTitle }];
  }
  if (!detailTitleSettled) {
    return [parent, { label: pendingLabel, pending: true }];
  }
  return [parent, { label: placeholderLabel }];
}

export const BRANCH_DETAIL_PLACEHOLDER_LABEL = "Branch";

type BreadcrumbArgs = {
  detailSessionId: string | null;
  detailBranchId: string | null;
  detailAgentSlug: string | null;
  detailDocumentSlug?: string | null;
  documentsListHref?: string;
  documentListNavId?: NavId;
  detailAncestors?: readonly TopbarBreadcrumb[];
  detailTitle: string | null;
  detailTitleSettled: boolean;
  navId: NavId;
  sessionsListHref: string;
  branchBackHref: string;
  branchBackLabel: BranchBackLabel;
  agentsListHref: string;
  projectContext?: { teamId: string; projectId?: string; archived: boolean };
};
