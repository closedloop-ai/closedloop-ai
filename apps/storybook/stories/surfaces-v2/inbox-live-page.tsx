import {
  InboxV2NotificationsUpdate,
  type InboxV2NotificationsUpdateProps,
} from "@repo/app/inbox/components/inbox-v2-notifications/inbox-v2-notifications-update";
import { useState } from "react";
import { LivePage } from "./live-page";

export function InboxLivePage(args: InboxV2NotificationsUpdateProps) {
  const [inboxCount, setInboxCount] = useState(0);
  return (
    <LivePage activePath="/inbox" counts={{ "/inbox": inboxCount }}>
      <InboxV2NotificationsUpdate
        key={`${args.initialTab}-${args.initialSelectedId}`}
        {...args}
        onBadgeCountChange={setInboxCount}
      />
    </LivePage>
  );
}
