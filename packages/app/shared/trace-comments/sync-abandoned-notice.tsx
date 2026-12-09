"use client";

import { Badge } from "@repo/design-system/components/ui/badge";

export function SyncAbandonedNotice({
  commentId,
  isAuthor,
  onRetrySync,
}: Readonly<{
  commentId: string;
  isAuthor: boolean;
  onRetrySync?: (commentId: string) => void;
}>) {
  return (
    <>
      <Badge role="status" variant="error">
        {isAuthor ? "Sync failed" : "Author's edit never synced"}
      </Badge>
      {onRetrySync ? (
        <button
          aria-label="Retry syncing trace note"
          className="fp-retry-btn"
          onClick={(event) => {
            event.stopPropagation();
            onRetrySync(commentId);
          }}
          title="Retry sync"
          type="button"
        >
          Retry
        </button>
      ) : null}
    </>
  );
}
