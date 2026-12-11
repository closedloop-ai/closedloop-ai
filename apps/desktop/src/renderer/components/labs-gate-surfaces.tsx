import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { EmptyState } from "@closedloop-ai/design-system/components/ui/empty-state";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import { Link } from "@repo/navigation/link";
import { FlaskConicalIcon } from "lucide-react";
import type { ReactNode } from "react";
import { pageTitleForNav } from "../navigation/nav-config";
import {
  DEFAULT_NAV_ID,
  hrefForNavId,
  type NavId,
} from "../navigation/route-table";
import { LabsPageOutcome } from "../navigation/use-nav-gates";
import { PageShell } from "./layout/page-shell";

export function labsGatedPage(
  outcome: LabsPageOutcome,
  pageId: NavId,
  action?: ReactNode
): ReactNode {
  if (outcome === LabsPageOutcome.Redirect) {
    return <LabsPageUnavailable action={action} pageId={pageId} />;
  }
  if (outcome === LabsPageOutcome.Hold) {
    return <LabsPageHold pageId={pageId} />;
  }
  return null;
}

export function LabsPageUnavailable({
  action,
  pageId,
}: Readonly<{ action?: ReactNode; pageId: NavId }>) {
  const title = pageTitleForNav(pageId);
  const recovery = labsPageRecovery(title);
  return (
    <PageShell title={title}>
      <EmptyState
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button asChild variant="outline">
              <Link href={recovery.href}>{recovery.actionLabel}</Link>
            </Button>
            {action}
          </div>
        }
        description={recovery.description}
        icon={FlaskConicalIcon}
        title={`${title} is turned off`}
      />
    </PageShell>
  );
}

export function LabsPageHold({ pageId }: Readonly<{ pageId: NavId }>) {
  const title = pageTitleForNav(pageId);
  return (
    <PageShell title={title}>
      <Skeleton
        aria-label={`Loading ${title}`}
        aria-live="polite"
        className="h-96 w-full"
        role="status"
      />
    </PageShell>
  );
}

function labsPageRecovery(title: string): {
  href: string;
  actionLabel: string;
  description: string;
} {
  return {
    actionLabel: `Go to ${pageTitleForNav(DEFAULT_NAV_ID)}`,
    description: `${title} is not enabled for your account.`,
    href: hrefForNavId(DEFAULT_NAV_ID),
  };
}
