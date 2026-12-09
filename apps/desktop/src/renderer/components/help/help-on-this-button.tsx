import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@closedloop-ai/design-system/components/ui/tooltip";
import { Link } from "@repo/navigation/link";
import { CircleHelp } from "lucide-react";
import type { DocsAnchor } from "../../navigation/docs-anchor";
import { helpPageHref } from "../../navigation/route-table";
import { useDocsHelpSurfaceEnabled } from "../../navigation/use-nav-gates";

export function HelpOnThisButton({
  anchor,
}: Readonly<{ anchor: DocsAnchor | null }>) {
  const flagOn = useDocsHelpSurfaceEnabled();
  if (!(flagOn && anchor)) {
    return null;
  }
  const label = "Help on this screen";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          asChild
          className="app-region-no-drag touch:min-h-tap-min touch:min-w-tap-min text-[var(--muted-foreground)]"
          size="icon-sm"
          variant="ghost"
        >
          <Link href={helpPageHref(anchor.page, anchor.heading)}>
            <CircleHelp className="size-4" />
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
