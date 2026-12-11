"use client";

import type { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactSubscriptionLevel } from "@repo/api/src/types/notification";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  BellIcon,
  BellOffIcon,
  BookmarkIcon,
  ChevronDownIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { ArtifactDetailContentOnly } from "../../../shared/components/artifact-detail-shell/artifact-detail-content-only";
import type { ArtifactDetailTab } from "../../../shared/lib/artifact-detail-tab";
import type { NavReferrerSurface } from "../../../shared/lib/nav-referrer";
import type { InboxCopy } from "../../lib/inbox-copy";
import { INBOX_ARTIFACT_ICONS } from "./inbox-artifact-icons";
import { InboxArtifactLink } from "./inbox-artifact-link";

export type InboxSideViewProps = {
  artifactId: string;
  artifactType: ArtifactType;
  title: string;
  slug: string | null;
  copy: Pick<InboxCopy, "actions" | "subscriptions">;
  subscriptionLevel: ArtifactSubscriptionLevel | null;
  onSetSubscription: (level: ArtifactSubscriptionLevel) => void;
  notification: { bookmarked: boolean; archived: boolean } | null;
  onBookmark: () => void;
  onArchive: () => void;
  onBack?: () => void;
  backLabel?: string;
  referrer: NavReferrerSurface | null;
  contentTab?: ArtifactDetailTab;
  children: ReactNode;
};

export function InboxSideView({
  artifactId,
  artifactType,
  title,
  slug,
  copy,
  subscriptionLevel,
  onSetSubscription,
  notification,
  onBookmark,
  onArchive,
  onBack,
  backLabel,
  referrer,
  contentTab,
  children,
}: InboxSideViewProps) {
  const optedOut = subscriptionLevel === ArtifactSubscriptionLevel.MentionsOnly;
  const menuLabel = optedOut
    ? copy.subscriptions.optBackIn
    : copy.subscriptions.optOut;
  const ArtifactIcon = INBOX_ARTIFACT_ICONS[artifactType];
  return (
    <section
      aria-label={title}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        {onBack ? (
          <Button
            aria-label={backLabel}
            className="lg:hidden"
            onClick={onBack}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowLeftIcon />
          </Button>
        ) : null}
        <ArtifactIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <InboxArtifactLink
          className="min-w-0 flex-1 truncate text-sm"
          id={artifactId}
          linkClassName="hover:underline"
          referrer={referrer}
          type={artifactType}
        >
          {slug ? <strong>{slug} · </strong> : null}
          {title}
        </InboxArtifactLink>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              {optedOut ? <BellOffIcon /> : <BellIcon />}
              {optedOut
                ? copy.subscriptions.mentionsOnly
                : copy.subscriptions.subscribed}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                onSetSubscription(
                  optedOut
                    ? ArtifactSubscriptionLevel.Subscribed
                    : ArtifactSubscriptionLevel.MentionsOnly
                )
              }
            >
              {menuLabel}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {notification ? (
          <>
            <Button
              aria-label={copy.actions.bookmark}
              aria-pressed={notification.bookmarked}
              onClick={onBookmark}
              size="icon-sm"
              variant="ghost"
            >
              <BookmarkIcon
                className={notification.bookmarked ? "fill-current" : undefined}
              />
            </Button>
            <Button
              aria-label={copy.actions.archive}
              aria-pressed={notification.archived}
              onClick={onArchive}
              size="icon-sm"
              variant="ghost"
            >
              <ArchiveIcon />
            </Button>
          </>
        ) : null}
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <ArtifactDetailContentOnly tab={contentTab}>
          {children}
        </ArtifactDetailContentOnly>
      </div>
    </section>
  );
}
