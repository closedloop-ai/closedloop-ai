"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { copyToClipboard } from "@repo/app/shared/lib/clipboard-utils";
import { downloadAsMarkdown } from "@repo/app/shared/lib/download-utils";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useCallback } from "react";
import { useDeleteDocument } from "./use-documents";

type UseArtifactActionsConfig = {
  artifact: DocumentDetail;
  redirectPath: string;
};

export function useDocumentActions(config: UseArtifactActionsConfig) {
  const { artifact, redirectPath } = config;
  const navigation = useNavigation();

  const deleteArtifact = useDeleteDocument();

  const isDeleting = deleteArtifact.isPending;

  const handleDelete = useCallback(
    (): Promise<boolean> =>
      new Promise((resolve) => {
        deleteArtifact.mutate(artifact.id, {
          onSuccess: () => {
            toast.success("Artifact deleted");
            navigation.navigate(redirectPath);
            resolve(true);
          },
          onError: () => {
            resolve(false);
          },
        });
      }),
    [artifact.id, deleteArtifact, redirectPath, navigation]
  );

  const handleDownload = useCallback(() => {
    const content = artifact.version.content ?? "";
    const fileName =
      artifact.fileName ??
      `${artifact.title.toLowerCase().replaceAll(/\s+/g, "-")}.md`;

    downloadAsMarkdown(content, fileName);
    toast.success("Downloaded as markdown");
  }, [artifact.version.content, artifact.fileName, artifact.title]);

  const handleCopy = useCallback(async () => {
    const content = artifact.version.content ?? "";
    const success = await copyToClipboard(content);

    if (success) {
      toast.success("Copied to clipboard");
    } else {
      toast.error("Failed to copy to clipboard");
    }
  }, [artifact.version.content]);

  return {
    handleDelete,
    handleDownload,
    handleCopy,

    isDeleting,
  };
}
