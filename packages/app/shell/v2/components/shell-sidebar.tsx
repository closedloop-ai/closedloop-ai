"use client";

import { NavigationDestinationStatus } from "@repo/api/src/types/navigation-view-model";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarNavLinkItem,
} from "@repo/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@repo/design-system/components/ui/sidebar-collapsible-section";
import { SidebarCountBadge } from "@repo/design-system/components/ui/sidebar-count-badge";
import { Fragment, type ReactNode } from "react";
import { isActiveDestination } from "../lib/active-destination";
import {
  type NavigationCountNoun,
  type NavigationEntryModel,
  type NavigationSectionModel,
  navigationCountNounFor,
} from "../lib/navigation-section-model";

export const ENTRY_STATE_WORD = {
  [NavigationDestinationStatus.Ready]: null,
  [NavigationDestinationStatus.Pending]: "Loading",
  [NavigationDestinationStatus.CapabilityError]: "Unavailable",
  [NavigationDestinationStatus.Unavailable]: null,
  [NavigationDestinationStatus.Forbidden]: null,
} as const satisfies Record<NavigationDestinationStatus, string | null>;

export type ShellSidebarProps = {
  readonly sections: readonly NavigationSectionModel[];
  readonly activePath?: string | null;
  readonly workspaceHeader?: ReactNode;
  readonly footer?: ReactNode;
  readonly leading?: ReactNode;
  readonly renderControl?: (controlId: string) => ReactNode;
  readonly renderIcon?: (destinationId: string) => ReactNode;
  readonly sectionPersistenceKeyPrefix?: string;
};

export function ShellSidebar({
  activePath = null,
  footer,
  leading,
  renderControl,
  renderIcon,
  sectionPersistenceKeyPrefix,
  sections,
  workspaceHeader,
}: ShellSidebarProps) {
  return (
    <Sidebar variant="inset">
      {leading}
      {workspaceHeader ? (
        <SidebarHeader className="pb-0">
          <SidebarMenu>
            <SidebarMenuItem>{workspaceHeader}</SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
      ) : null}

      <SidebarContent className="gap-1 pt-2">
        {sections.map((section) => (
          <ShellSidebarSection
            activePath={activePath}
            key={section.id}
            persistenceKeyPrefix={sectionPersistenceKeyPrefix}
            renderControl={renderControl}
            renderIcon={renderIcon}
            section={section}
          />
        ))}
      </SidebarContent>

      {footer ? (
        <SidebarFooter className="gap-2">{footer}</SidebarFooter>
      ) : null}
    </Sidebar>
  );
}

function ShellSidebarSection({
  activePath,
  nested = false,
  persistenceKeyPrefix,
  renderControl,
  renderIcon,
  section,
}: {
  activePath: string | null;
  nested?: boolean;
  persistenceKeyPrefix?: string;
  renderControl?: (controlId: string) => ReactNode;
  renderIcon?: (destinationId: string) => ReactNode;
  section: NavigationSectionModel;
}) {
  const body = (
    <>
      <ShellSidebarControls
        controlIds={section.leadingControlIds}
        renderControl={renderControl}
      />
      {section.entries.length > 0 ? (
        <SidebarMenu className="gap-0">
          {section.entries.map((entry) => (
            <ShellSidebarRow
              activePath={activePath}
              entry={entry}
              key={entry.id}
              renderIcon={renderIcon}
            />
          ))}
        </SidebarMenu>
      ) : null}
      <ShellSidebarControls
        controlIds={section.trailingControlIds}
        renderControl={renderControl}
      />
      {section.sections.map((child) => (
        <ShellSidebarSection
          activePath={activePath}
          key={child.id}
          nested
          persistenceKeyPrefix={persistenceKeyPrefix}
          renderControl={renderControl}
          renderIcon={renderIcon}
          section={child}
        />
      ))}
    </>
  );

  if (!section.collapsible) {
    return nested ? body : <SidebarGroup className="p-1">{body}</SidebarGroup>;
  }

  return (
    <SidebarCollapsibleSection
      className={nested ? "px-0 py-1" : undefined}
      defaultOpen={section.defaultOpen}
      persistenceKey={
        persistenceKeyPrefix
          ? `${persistenceKeyPrefix}.${section.id}`
          : undefined
      }
      title={section.label}
    >
      {body}
    </SidebarCollapsibleSection>
  );
}

function ShellSidebarRow({
  activePath,
  entry,
  renderIcon,
}: {
  activePath: string | null;
  entry: NavigationEntryModel;
  renderIcon?: (destinationId: string) => ReactNode;
}) {
  const icon = renderIcon?.(entry.id) ?? null;
  const stateWord = ENTRY_STATE_WORD[entry.status];
  const isActive = isActiveDestination(activePath, entry.href);

  if (entry.navigable && entry.href !== null) {
    return (
      <SidebarNavLinkItem
        className="text-sm"
        href={entry.href}
        icon={icon}
        isActive={isActive}
        title={entry.label}
        tooltip={entry.label}
        trailing={
          isActive || entry.badgeCount === null ? undefined : (
            <SidebarCountBadge
              count={entry.badgeCount}
              label={badgeLabel(entry.badgeCount, entry.countNoun, entry.label)}
              max={entry.badgeMax}
            />
          )
        }
      />
    );
  }

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        aria-disabled="true"
        className="text-sm aria-disabled:opacity-100"
        tooltip={entry.label}
      >
        {icon}
        <span>{entry.label}</span>
        {stateWord === null ? null : (
          <span className="ml-auto text-muted-foreground text-xs">
            {stateWord}
          </span>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function badgeLabel(
  count: number,
  countNoun: NavigationCountNoun | undefined,
  destinationLabel: string
): string {
  return countNoun === undefined
    ? `${count} in ${destinationLabel}`
    : `${count} ${navigationCountNounFor(count, countNoun)}`;
}

function ShellSidebarControls({
  controlIds,
  renderControl,
}: {
  controlIds: readonly string[];
  renderControl?: (controlId: string) => ReactNode;
}) {
  if (renderControl === undefined) {
    return null;
  }
  return controlIds.map((controlId) => (
    <Fragment key={controlId}>{renderControl(controlId)}</Fragment>
  ));
}
