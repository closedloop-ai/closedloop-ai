import type { TransactionClient } from "@repo/database";
import type { InboxChangeKind } from "@repo/realtime-contract/signals";
import { emitInboxChanges } from "../inbox-signal";

export function notificationsWritten(
  tx: TransactionClient,
  changes: readonly {
    organizationId: string;
    recipientId: string;
    notificationId: string;
    change: InboxChangeKind;
  }[]
): Promise<void> {
  return emitInboxChanges(tx, changes);
}
