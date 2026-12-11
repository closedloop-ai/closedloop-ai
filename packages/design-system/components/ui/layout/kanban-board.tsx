import {
  Children,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { ScrollArea } from "@closedloop-ai/design-system/components/ui/scroll-area";
import { cn } from "@closedloop-ai/design-system/lib/utils";

type KanbanBoardLayoutProps = {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  contentStyle?: CSSProperties;
  stackBelow?: boolean;
  viewportRef?: Ref<HTMLDivElement>;
};

export const KANBAN_COLUMN_WIDTH_PX = 320;
export const KANBAN_COLUMN_GAP_PX = 12;
export const KANBAN_BOARD_PADDING_PX = 16;

export function KanbanBoardLayout({
  children,
  className,
  contentClassName,
  contentStyle,
  stackBelow = false,
  viewportRef,
}: KanbanBoardLayoutProps) {
  return (
    <ScrollArea
      className={cn("min-h-0", className)}
      scrollbars={stackBelow ? "both" : "horizontal"}
      type="always"
      viewportRef={viewportRef}
    >
      <div
        className={cn(
          "flex gap-3 p-4",
          stackBelow
            ? "min-w-0 flex-col sm:min-w-max sm:flex-row"
            : "min-w-max",
          contentClassName
        )}
        style={contentStyle}
      >
        {children}
      </div>
    </ScrollArea>
  );
}

type KanbanColumnLayoutProps = {
  bodyRef?: Ref<HTMLDivElement>;
  header: ReactNode;
  children?: ReactNode;
  emptyState?: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  bodyStyle?: CSSProperties;
};

export function KanbanColumnLayout({
  header,
  children,
  emptyState,
  footer,
  className,
  bodyClassName,
  bodyRef,
  bodyStyle,
}: KanbanColumnLayoutProps) {
  const hasChildren = Children.count(children) > 0;

  return (
    <div
      className={cn(
        "flex min-h-0 w-[280px] shrink-0 flex-col overflow-hidden rounded-xl border bg-card/95 shadow-sm",
        className
      )}
    >
      <div className="shrink-0 border-b px-3 py-3">{header}</div>
      <div
        className={cn(
          "relative min-h-0 flex-1 overflow-y-auto p-1.5",
          bodyClassName
        )}
        data-slot="kanban-column-body"
        ref={bodyRef}
        style={bodyStyle}
      >
        {hasChildren ? children : emptyState}
      </div>
      {footer ? <div className="shrink-0 border-t px-2 py-1.5">{footer}</div> : null}
    </div>
  );
}

type KanbanColumnProps = {
  bodyRef?: Ref<HTMLDivElement>;
  bodyStyle?: CSSProperties;
  title: string;
  count?: number;
  icon?: ReactNode;
  trailing?: ReactNode;
  children?: ReactNode;
  emptyState?: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  headerClassName?: string;
  highlighted?: boolean;
  highlightedBodyClassName?: string;
};

export function KanbanColumn({
  title,
  count,
  icon,
  trailing,
  children,
  emptyState,
  footer,
  className,
  bodyClassName,
  headerClassName,
  highlighted = false,
  highlightedBodyClassName = "bg-accent/20",
  bodyRef,
  bodyStyle,
}: KanbanColumnProps) {
  return (
    <KanbanColumnLayout
      bodyClassName={cn(
        "transition-colors",
        highlighted && highlightedBodyClassName,
        bodyClassName
      )}
      bodyRef={bodyRef}
      bodyStyle={bodyStyle}
      className={className}
      emptyState={emptyState}
      footer={footer}
      header={
        <KanbanColumnHeader
          className={headerClassName}
          count={count}
          icon={icon}
          title={title}
          trailing={trailing}
        />
      }
    >
      {children}
    </KanbanColumnLayout>
  );
}

type KanbanColumnHeaderProps = {
  icon?: ReactNode;
  title: string;
  count?: number;
  trailing?: ReactNode;
  className?: string;
};

export function KanbanColumnHeader({
  icon,
  title,
  count,
  trailing,
  className,
}: KanbanColumnHeaderProps) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span className="font-semibold text-base">{title}</span>
      {count !== undefined ? (
        <span className="text-muted-foreground text-sm">{count}</span>
      ) : null}
      {trailing ? <div className="ml-auto shrink-0">{trailing}</div> : null}
    </div>
  );
}

type KanbanCardFrameProps = {
  children: ReactNode;
  className?: string;
  active?: boolean;
};

export function KanbanCardFrame({
  children,
  className,
  active = false,
}: KanbanCardFrameProps) {
  return (
    <div
      className={cn(
        "rounded-md border bg-card py-2 transition-colors",
        active && "border-primary/35 bg-primary/8 ring-1 ring-primary/20",
        className
      )}
    >
      {children}
    </div>
  );
}
