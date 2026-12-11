"use client";

import type { BasicUser } from "@repo/api/src/types/user";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { AssigneeAvatarName } from "@repo/app/shared/components/assignee-avatar";
import {
  ArtifactStatusVariant,
  type ArtifactStatusView,
} from "@repo/app/shared/lib/artifact-status-view-contract";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/design-system/components/ui/collapsible";
import { SECTION_HEADER_TOGGLE_CLASS } from "@repo/design-system/components/ui/section-header";
import { toast } from "@repo/design-system/components/ui/sonner";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { useNavigationAdapterOptional } from "@repo/navigation/provider";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import type { GenericArtifact } from "../fixtures";
import { ArtifactTypeIcons } from "./artifact-icons";
import { ABSOLUTE_HTTP_HREF } from "./linked-artifact-groups";
import {
  LinkedArtifactRowMenu,
  useLinkedArtifactsEditing,
} from "./linked-artifacts-editing";

export type ArtifactLinkedRecord = {
  href?: string | null;
  icon: LucideIcon;
  name: string;
  relationship: string;
  slug: string;
  type: string;
};

export type LinkedArtifactTableRow = {
  key: string;

  href: string | null;
  icon: LucideIcon;

  slug: string | null;
  name: string;
  /**
   * The artifact's own status, drawn in the Status column with the product's
   * status mark (ISS-14863). Absent or null: see `status`.
   */
  statusView?: ArtifactStatusView | null;
  /**
   * A short state word for a row with no status of its own (a pull request's
   * lifecycle), drawn in the Status column. Absent or null with no
   * `statusView`: a blank cell.
   */
  status?: string | null;
  /**
   * Absent: the artifact has no assignee (a session, a pull request), so the
   * cell stays blank. `null`: an artifact nobody is assigned to, drawn as
   * Unassigned.
   */
  assignee?: BasicUser | null;
  /**
   * Every link behind this row that a person may remove, all of which its
   * Unlink removes (one far artifact can be linked more than once, ISS-14863).
   * Absent or empty: the row renders no Unlink (no link, or any of its links
   * one a sync would re-create).
   */
  linkIds?: readonly string[];
};

export type LinkedArtifactTableGroup = {
  key: string;
  heading: string;
  rows: readonly LinkedArtifactTableRow[];
  /**
   * `true`: no heading and no region of its own, for a group inside a section
   * the host already titles (an issue's Sub-issues section). The column labels
   * keep their row, and the group does not collapse.
   */
  hideHeading?: boolean;
};

const ARTIFACT_COLUMN_LABEL = "Artifact";
const TYPE_COLUMN_LABEL = "Type";
const RELATIONSHIP_COLUMN_LABEL = "Relationship";
export const LINKED_ARTIFACT_STATUS_COLUMN_LABEL = "Status";
export const LINKED_ARTIFACT_ASSIGNEE_COLUMN_LABEL = "Assignee";
const FLAT_COLUMNS =
  "grid-cols-2 md:grid-cols-[minmax(0,1.6fr)_10rem_12rem] md:gap-0";
// Fixed from md up, so every group's Status and Assignee line up with the
// groups around it. 13rem holds the longest status mark, "In progress ·
// Changes requested" (205px measured).
const GROUPED_COLUMNS =
  "grid-cols-[minmax(0,1fr)_auto_auto] md:grid-cols-[minmax(0,1fr)_13rem_10rem]";

const GROUPED_COLUMNS_EDITABLE =
  "grid-cols-[minmax(0,1fr)_auto_auto_2rem] md:grid-cols-[minmax(0,1fr)_13rem_10rem_2rem]";
const ROW_CLASS =
  "grid min-h-12 w-full items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-left text-sm transition-colors last:border-b-0 hover:bg-muted/40 md:py-0";

export function LinkedArtifactsTable({
  artifact,
  records,
}: {
  artifact?: GenericArtifact;
  records?: readonly ArtifactLinkedRecord[];
}) {
  const linked = records ?? [
    {
      icon: ArtifactTypeIcons.Document,
      slug: "PRD-595",
      name: "Generic artifact and project experience",
      type: "Document",
      relationship: "Defines",
    },
    {
      icon: ArtifactTypeIcons.Branch,
      slug: "BR-2048",
      name: "prototype/generic-artifacts-web-master",
      type: "Branch",
      relationship: "Implemented by",
    },
    {
      icon: ArtifactTypeIcons.Session,
      slug: "SES-7B91",
      name: "Prototype generic artifact shells",
      type: "Session",
      relationship: `Updated ${artifact?.slug}`,
    },
  ];
  return (
    <div className="w-full border-y">
      <div
        className={`grid gap-x-4 gap-y-1 border-b bg-muted/30 px-4 py-2 text-muted-foreground text-xs ${FLAT_COLUMNS}`}
      >
        <span className="col-span-2 md:col-span-1">
          {ARTIFACT_COLUMN_LABEL}
        </span>
        <span>{TYPE_COLUMN_LABEL}</span>
        <span>{RELATIONSHIP_COLUMN_LABEL}</span>
      </div>
      {linked.map((item) => {
        const Row = linkedRecordRow(item.href);
        return (
          <Row
            className={`${ROW_CLASS} ${FLAT_COLUMNS}`}
            key={`${item.slug}:${item.relationship}`}
            {...linkedRecordRowProps(item)}
          >
            <LinkedArtifactIdentity
              className="col-span-2 md:col-span-1"
              icon={item.icon}
              name={item.name}
              slug={item.slug}
            />
            <span className="text-muted-foreground">{item.type}</span>
            <span className="text-muted-foreground">{item.relationship}</span>
          </Row>
        );
      })}
    </div>
  );
}

/**
 * Linked artifacts grouped under the host's headings (PLN-2175 M1). The group
 * heading names the type, so there is no Type column; every row of every group
 * is drawn, with no cap (Kerensa Whitlock, 2026-10-09). The columns are the artifact,
 * its Status and its Assignee; there is no Relationship column, since nearly
 * every link reads "Produces" (Nerys Applethwaite, 2026-12-01, ISS-14863).
 */
export function LinkedArtifactGroupsTable({
  groups,
}: {
  groups: readonly LinkedArtifactTableGroup[];
}) {
  return (
    <div className="flex w-full flex-col gap-6">
      {groups
        .filter((group) => group.rows.length > 0)
        .map((group) => (
          <LinkedArtifactGroup group={group} key={group.key} />
        ))}
    </div>
  );
}

function LinkedArtifactGroup({ group }: { group: LinkedArtifactTableGroup }) {
  const headingId = useId();
  const [open, setOpen] = useState(true);
  const editable = useLinkedArtifactsEditing() !== null;
  const columns = editable ? GROUPED_COLUMNS_EDITABLE : GROUPED_COLUMNS;
  if (group.hideHeading === true) {
    return (
      <div className="w-full border-y">
        <div
          className={`grid gap-x-4 border-b bg-muted/30 px-4 py-2 text-muted-foreground text-xs ${columns}`}
        >
          <span />
          <LinkedArtifactColumnLabels />
        </div>
        {group.rows.map((row) => (
          <GroupedRow columns={columns} key={row.key} row={row} />
        ))}
      </div>
    );
  }
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <Collapsible asChild onOpenChange={setOpen} open={open}>
      <section aria-labelledby={headingId} className="w-full border-y">
        <div
          className={`grid gap-x-4 bg-muted/30 px-4 py-2 text-muted-foreground text-xs ${open ? "border-b" : ""} ${columns}`}
        >
          <h3 className="font-medium text-foreground text-sm" id={headingId}>
            <CollapsibleTrigger
              className={cn(
                "flex items-center gap-2 text-left",
                SECTION_HEADER_TOGGLE_CLASS
              )}
            >
              {group.heading}
              <Chevron aria-hidden className="size-4 shrink-0" />
            </CollapsibleTrigger>
          </h3>
          {open ? <LinkedArtifactColumnLabels /> : null}
        </div>
        <CollapsibleContent>
          {group.rows.map((row) => (
            <GroupedRow columns={columns} key={row.key} row={row} />
          ))}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function LinkedArtifactColumnLabels() {
  return (
    <>
      <span className="self-end">{LINKED_ARTIFACT_STATUS_COLUMN_LABEL}</span>
      <span className="self-end">{LINKED_ARTIFACT_ASSIGNEE_COLUMN_LABEL}</span>
    </>
  );
}

function GroupedRow({
  columns,
  row,
}: {
  columns: string;
  row: LinkedArtifactTableRow;
}) {
  const editing = useLinkedArtifactsEditing();
  const identityId = useId();
  const removableLinkIds =
    editing !== null && row.linkIds !== undefined && row.linkIds.length > 0
      ? row.linkIds
      : null;
  const content = (
    <>
      <LinkedArtifactIdentity
        icon={row.icon}
        id={removableLinkIds === null ? undefined : identityId}
        name={row.name}
        slug={row.slug}
      />{" "}
      <LinkedArtifactStatusCell row={row} />{" "}
      <LinkedArtifactAssigneeCell assignee={row.assignee} />
    </>
  );
  if (editing !== null && removableLinkIds !== null) {
    return (
      <div className={`${ROW_CLASS} ${columns}`}>
        <GroupedRowDestination
          className={
            "col-span-3 grid grid-cols-subgrid items-center self-stretch"
          }
          href={row.href}
        >
          {content}
        </GroupedRowDestination>
        <LinkedArtifactRowMenu
          describedBy={identityId}
          disabled={removableLinkIds.some((linkId) =>
            editing.pendingLinkIds.has(linkId)
          )}
          linkIds={removableLinkIds}
          onRemove={editing.onRemove}
        />
      </div>
    );
  }
  return (
    <GroupedRowDestination
      className={`${ROW_CLASS} ${columns}`}
      href={row.href}
    >
      {content}
    </GroupedRowDestination>
  );
}

/**
 * The product's status mark for an artifact with a status of its own (the
 * mark the Issues and Projects lists draw), else the row's state word, else
 * nothing.
 */
function LinkedArtifactStatusCell({ row }: { row: LinkedArtifactTableRow }) {
  if (row.statusView) {
    return (
      <span className="flex min-w-0">
        <ArtifactStatus
          variant={ArtifactStatusVariant.CompactCell}
          view={row.statusView}
        />
      </span>
    );
  }
  return (
    <span className="truncate text-muted-foreground text-xs">
      {row.status ?? ""}
    </span>
  );
}

/**
 * The list rows' avatar and name; Unassigned for `null`, blank when the
 * artifact has no assignee. Below md the name is visually hidden, so the
 * avatar alone holds the column.
 */
function LinkedArtifactAssigneeCell({
  assignee,
}: {
  assignee: BasicUser | null | undefined;
}) {
  if (assignee === undefined) {
    return <span />;
  }
  return (
    <AssigneeAvatarName assignee={assignee} nameClassName="max-md:sr-only" />
  );
}

function LinkedArtifactIdentity({
  className,
  icon: Icon,
  id,
  name,
  slug,
}: {
  className?: string;
  icon: LucideIcon;
  id?: string;
  name: string;
  slug: string | null;
}) {
  return (
    <span
      className={`flex min-w-0 items-center gap-2 ${className ?? ""}`}
      id={id}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      {slug ? (
        <span className="font-mono text-muted-foreground text-xs max-md:shrink-0">
          {slug}
        </span>
      ) : null}{" "}
      <span className="truncate font-medium">{name}</span>
    </span>
  );
}

function linkedRecordRow(href: string | null | undefined) {
  if (href === undefined) {
    return "button";
  }
  return href === null ? "div" : "a";
}
function linkedRecordRowProps({ href, slug }: ArtifactLinkedRecord) {
  if (href === undefined) {
    const onClick = () => toast.success(`Opened ${slug}`);
    return { onClick, type: "button" as const };
  }
  if (href === null || !ABSOLUTE_HTTP_HREF.test(href)) {
    return href === null ? {} : { href };
  }
  return { href, rel: "noreferrer", target: "_blank" };
}

function GroupedRowDestination({
  children,
  className,
  href,
}: {
  children: ReactNode;
  className: string;
  href: string | null;
}) {
  const navigation = useNavigationAdapterOptional();
  if (href === null) {
    return <div className={className}>{children}</div>;
  }
  if (ABSOLUTE_HTTP_HREF.test(href)) {
    return (
      <a className={className} href={href} rel="noreferrer" target="_blank">
        {children}
      </a>
    );
  }
  if (navigation === null) {
    return (
      <a className={className} href={href}>
        {children}
      </a>
    );
  }
  return (
    <Link className={className} href={href}>
      {children}
    </Link>
  );
}
