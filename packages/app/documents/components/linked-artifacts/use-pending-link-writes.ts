import { artifactLinkKeys } from "@repo/app/documents/hooks/use-artifact-links";
import { useIsFetching } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

export function usePendingLinkWrites() {
  const [writes, setWrites] = useState<ReadonlyMap<string, boolean>>(
    () => new Map()
  );
  const rereading = useIsFetching({ queryKey: artifactLinkKeys.lists() }) > 0;
  const settledWaiting = [...writes.values()].some(Boolean);

  useEffect(() => {
    if (!rereading && settledWaiting) {
      setWrites(
        (current) => new Map([...current].filter(([, succeeded]) => !succeeded))
      );
    }
  }, [rereading, settledWaiting]);

  const track = useCallback((id: string, write: Promise<unknown>) => {
    setWrites((current) => new Map(current).set(id, false));
    write.then(
      () => setWrites((current) => new Map(current).set(id, true)),
      () =>
        setWrites((current) => {
          const next = new Map(current);
          next.delete(id);
          return next;
        })
    );
  }, []);

  return { pendingIds: new Set(writes.keys()), track };
}

export type PendingLinkWrites = ReturnType<typeof usePendingLinkWrites>;
