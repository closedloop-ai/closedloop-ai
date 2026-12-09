"use client";

import { DocSyncRoom } from "@repo/collaboration/client/doc-sync-room";
import type { ReactNode } from "react";
import {
  UnifiedCommentSourceProvider,
  type UnifiedCommentSourceProviderProps,
} from "./feed-sidebar/sources/unified-comment-source-provider";

type DocumentEditorRoomsProps = {
  roomId: string | null;
  readOnly: boolean;
  unifiedComments: Omit<UnifiedCommentSourceProviderProps, "children">;
  children: ReactNode;
};

export function DocumentEditorRooms({
  roomId,
  readOnly,
  unifiedComments,
  children,
}: Readonly<DocumentEditorRoomsProps>) {
  const body = (
    <UnifiedCommentSourceProvider
      key={unifiedComments.documentId}
      {...unifiedComments}
    >
      {children}
    </UnifiedCommentSourceProvider>
  );
  return roomId ? (
    <DocSyncRoom readOnly={readOnly} roomId={roomId}>
      {body}
    </DocSyncRoom>
  ) : (
    body
  );
}
