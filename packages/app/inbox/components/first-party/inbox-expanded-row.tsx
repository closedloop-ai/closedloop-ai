"use client";

import type { MentionUser } from "../../../shared/lib/mentions";
import { useInboxThreadExpansion } from "../../hooks/use-inbox-thread-expansion";
import {
  InboxNotificationRow,
  type InboxNotificationRowProps,
} from "./inbox-notification-row";

export type InboxExpandedRowProps = Omit<
  InboxNotificationRowProps,
  "expansion"
> & {
  threadId: string;
  usersById: ReadonlyMap<string, MentionUser>;
};

export function InboxExpandedRow({
  threadId,
  usersById,
  ...rowProps
}: InboxExpandedRowProps) {
  const expansion = useInboxThreadExpansion({
    row: rowProps.row,
    threadId,
    usersById,
    onResolve: rowProps.onResolve,
  });
  return <InboxNotificationRow {...rowProps} expansion={expansion} />;
}
