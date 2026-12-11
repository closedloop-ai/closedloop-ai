import {
  inboxNotifications,
  inboxNotificationsPersonalState,
} from "@repo/app/inbox/components/inbox-v2-notifications/inbox-notifications-fixtures";
import { countInboxBadge } from "@repo/app/inbox/components/inbox-v2-notifications/inbox-notifications-model";
import {
  MyArtifactsDesign,
  type MyArtifactsDesignProps,
} from "@repo/app/my-tasks/components/my-artifacts-design/my-artifacts-design";
import { myArtifactsLabels } from "@repo/app/my-tasks/components/my-artifacts-design/my-artifacts-design-labels";
import { useState } from "react";
import { LivePage } from "./live-page";

export const MY_ARTIFACTS_PATH = "/my-artifacts";

const INBOX_UNREAD_COUNT = countInboxBadge(
  inboxNotifications,
  inboxNotificationsPersonalState.archivedIds
);

export function MyArtifactsLivePage(args: MyArtifactsDesignProps) {
  const [newCount, setNewCount] = useState(0);
  return (
    <LivePage
      activePath={MY_ARTIFACTS_PATH}
      counts={{ "/inbox": INBOX_UNREAD_COUNT, [MY_ARTIFACTS_PATH]: newCount }}
      replacements={{
        "/my-artifacts": {
          href: MY_ARTIFACTS_PATH,
          title: myArtifactsLabels.title,
        },
      }}
    >
      <MyArtifactsDesign
        key={args.initialView}
        {...args}
        onNewCountChange={setNewCount}
      />
    </LivePage>
  );
}
