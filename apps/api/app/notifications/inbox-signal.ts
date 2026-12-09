import type { TransactionClient } from "@repo/database";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  type InboxChangeKind,
  InboxSignalType,
} from "@repo/realtime-contract/signals";
import { emitSignals } from "@repo/realtime-server/emit-signal";

export function emitInboxChanged(
  tx: Pick<TransactionClient, "$executeRaw">,
  change: {
    organizationId: string;
    recipientId: string;
    notificationId: string;
    change: InboxChangeKind;
  }
): Promise<void> {
  return emitInboxChanges(tx, [change]);
}

export function emitInboxChanges(
  tx: Pick<TransactionClient, "$executeRaw">,
  changes: readonly {
    organizationId: string;
    recipientId: string;
    notificationId: string;
    change: InboxChangeKind;
  }[]
): Promise<void> {
  return emitSignals(
    tx,
    changes.map((change) => ({
      channel: formatChannelAddress(
        ChannelKind.Notifications,
        change.organizationId,
        [change.recipientId]
      ),
      signal: {
        type: InboxSignalType.Changed,
        data: { notificationId: change.notificationId, change: change.change },
      },
    }))
  );
}
