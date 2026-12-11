"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useCallback, useRef } from "react";

type UseRemoteVersionPublishedConfig = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

export function useRemoteVersionPublished({
  document,
  currentVersion,
  onVersionChange,
}: UseRemoteVersionPublishedConfig) {
  const acknowledgedVersionRef = useRef(document.latestVersion);

  const acknowledgeVersion = useCallback((version: number) => {
    acknowledgedVersionRef.current = Math.max(
      acknowledgedVersionRef.current,
      version
    );
  }, []);

  const handleRemoteVersionPublished = useCallback(
    (updated: DocumentDetail) => {
      const knownVersion = Math.max(
        document.latestVersion,
        acknowledgedVersionRef.current
      );
      if (updated.latestVersion <= knownVersion) {
        return;
      }
      acknowledgedVersionRef.current = updated.latestVersion;
      const wasViewingLatest = currentVersion === document.latestVersion;
      if (wasViewingLatest) {
        onVersionChange(updated.latestVersion);
      }
      toast(`A new version was published (v${updated.latestVersion}).`);
    },
    [currentVersion, document.latestVersion, onVersionChange]
  );

  return { acknowledgeVersion, handleRemoteVersionPublished };
}
