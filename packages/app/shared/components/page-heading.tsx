import { cn } from "@repo/design-system/lib/utils";

export function PageHeading({
  children,
  className,
}: Readonly<{ children: string; className?: string }>) {
  if (children.length === 0) {
    return null;
  }
  return <h1 className={cn("sr-only", className)}>{children}</h1>;
}
