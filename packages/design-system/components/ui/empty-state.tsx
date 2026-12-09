import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@closedloop-ai/design-system/components/ui/empty";
import { cn } from "@closedloop-ai/design-system/lib/utils";

type EmptyStateSize = "default" | "compact";

type EmptyStateTitleTag = "h1" | "h2" | "h3";

type EmptyStateProps = {
  icon: LucideIcon;
  title: string;
  titleAs?: EmptyStateTitleTag;
  description?: string;
  className?: string;
  action?: ReactNode;
  size?: EmptyStateSize;
};

export function EmptyState({
  icon: Icon,
  title,
  titleAs,
  description,
  className,
  action,
  size = "default",
}: Readonly<EmptyStateProps>) {
  const TitleTag = titleAs;
  return (
    <Empty
      className={cn(
        size === "compact" ? "gap-4 py-6 md:p-6" : "py-12",
        className
      )}
      data-slot="empty-state"
    >
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon className="size-6" />
        </EmptyMedia>
        <EmptyTitle>{TitleTag ? <TitleTag>{title}</TitleTag> : title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
