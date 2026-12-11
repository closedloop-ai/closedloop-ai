import {
  CHANNEL_SEGMENT_SEPARATOR,
  ChannelKind,
} from "@repo/realtime-contract/channels";
import {
  GRANT_WILDCARD,
  type Grant,
  GrantAccess,
} from "@repo/realtime-contract/grants";

export type RealtimeGrantContext = {
  organizationId: string;
  userId: string;
};

export function buildRealtimeGrants(context: RealtimeGrantContext): Grant[] {
  return Object.values(REALTIME_GRANT_POLICY).flatMap((grantsFor) =>
    grantsFor(context)
  );
}

const REALTIME_GRANT_POLICY: Record<
  ChannelKind,
  (context: RealtimeGrantContext) => Grant[]
> = {
  [ChannelKind.Branches]: ({ organizationId }) => [
    {
      pattern: [ChannelKind.Branches, organizationId, GRANT_WILDCARD].join(
        CHANNEL_SEGMENT_SEPARATOR
      ),
      access: GrantAccess.Read,
    },
  ],
  [ChannelKind.Comments]: ({ organizationId }) => [
    {
      pattern: [ChannelKind.Comments, organizationId, GRANT_WILDCARD].join(
        CHANNEL_SEGMENT_SEPARATOR
      ),
      access: GrantAccess.Read,
    },
  ],
  [ChannelKind.Document]: () => [],
  [ChannelKind.Notifications]: ({ organizationId, userId }) => [
    {
      pattern: [ChannelKind.Notifications, organizationId, userId].join(
        CHANNEL_SEGMENT_SEPARATOR
      ),
      access: GrantAccess.Read,
    },
  ],
  [ChannelKind.DocumentVersions]: ({ organizationId }) => [
    {
      pattern: [
        ChannelKind.DocumentVersions,
        organizationId,
        GRANT_WILDCARD,
      ].join(CHANNEL_SEGMENT_SEPARATOR),
      access: GrantAccess.Read,
    },
  ],
};
