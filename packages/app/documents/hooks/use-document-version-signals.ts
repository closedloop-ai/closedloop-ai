"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { SignalTypes } from "@repo/realtime-contract/signals";
import { useSignals } from "../../shared/realtime/use-signals";
import { useRefetchPublishedDocument } from "./use-refetch-published-document";

type UseDocumentVersionSignalsConfig = {
  document: Pick<DocumentDetail, "id" | "organizationId">;
  onRemoteVersionPublished: (updated: DocumentDetail) => void;
};

export function useDocumentVersionSignals({
  document,
  onRemoteVersionPublished,
}: UseDocumentVersionSignalsConfig): void {
  const refetch = useRefetchPublishedDocument(
    document.id,
    onRemoteVersionPublished
  );
  useSignals(versionsChannel(document.organizationId, document.id), {
    types: SignalTypes[ChannelKind.DocumentVersions],
    onSignal: () => {
      refetch();
    },
    onResync: () => {
      refetch();
    },
  });
}

function versionsChannel(
  organizationId: string,
  documentId: string
): string | null {
  try {
    return formatChannelAddress(ChannelKind.DocumentVersions, organizationId, [
      documentId,
    ]);
  } catch {
    return null;
  }
}
