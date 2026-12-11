"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { useCopyToClipboard } from "@repo/design-system/hooks/use-copy-to-clipboard";
import { Link } from "@repo/navigation/link";
import { CopyIcon, EllipsisVerticalIcon, EyeIcon } from "lucide-react";

export type AgentRowActionsMenuProps = {
  item: AgentComponent;
  getComponentHref?: (item: AgentComponent) => string;
};

export function AgentRowActionsMenu({
  item,
  getComponentHref,
}: AgentRowActionsMenuProps) {
  const [, copy] = useCopyToClipboard(1500);
  const detailHref = getComponentHref?.(item);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Component actions"
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <EllipsisVerticalIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {detailHref ? (
          <DropdownMenuItem asChild>
            <Link href={detailHref}>
              <EyeIcon className="size-3.5" />
              Open detail
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          onSelect={async () => {
            await copy(item.name);
          }}
        >
          <CopyIcon className="size-3.5" />
          Copy component name
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
