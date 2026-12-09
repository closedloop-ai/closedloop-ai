import { cn } from "@closedloop-ai/design-system/lib/utils";

type SidebarCountBadgeProps = Readonly<{
  count: number;
  className?: string;
  label?: string;
  max?: number;
}>;

export function SidebarCountBadge({
  count,
  className,
  label,
  max,
}: SidebarCountBadgeProps) {
  const display =
    max !== undefined && count > max ? `${max}+` : String(count);
  return (
    <span
      aria-label={label}
      className={cn(
        "ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 font-medium text-[10px] text-primary-foreground",
        className
      )}
      role={label ? "status" : undefined}
    >
      {display}
    </span>
  );
}
