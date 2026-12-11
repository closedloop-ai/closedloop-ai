"use client";

import { avatarInitial } from "@repo/design-system/components/ui/avatar";
import {
  PersonAvatar,
  PersonOverflowChip,
  PersonOverflowChipAccessibility,
} from "@repo/design-system/components/ui/person-avatar";
import { cn } from "@repo/design-system/lib/utils";
import {
  ANONYMOUS_USER_NAME,
  filterLiveOthers,
} from "../shared/presence-utils";
import { useDocSyncPeers } from "./doc-sync-peers";

type Peers = {
  others: readonly PresencePeer[];
  self: Pick<PresencePeer, "info"> | null;
};

export function Presence() {
  return <PresenceStack {...useDocSyncPeers()} />;
}

function PresenceStack({ others, self: currentUser }: Readonly<Peers>) {
  const liveOthers = filterLiveOthers(others);
  const hasMoreUsers = liveOthers.length > 3;
  const displayedOthers = hasMoreUsers ? liveOthers.slice(0, 3) : liveOthers;

  if (liveOthers.length === 0) {
    return null;
  }

  return (
    <div className="border-b px-4 py-2">
      <div className="flex items-center">
        {currentUser && (
          <UserAvatar
            avatar={currentUser.info.avatar}
            color={currentUser.info.color}
            isCurrentUser
            name={currentUser.info.name || "You"}
          />
        )}

        <div className="ml-2 flex -space-x-2">
          {displayedOthers.map(({ connectionId, info }) => (
            <UserAvatar
              avatar={info.avatar}
              color={info.color}
              key={connectionId}
              name={info.name || ANONYMOUS_USER_NAME}
            />
          ))}

          {hasMoreUsers && <OverflowPeers peers={liveOthers.slice(3)} />}
        </div>
      </div>
    </div>
  );
}

type UserAvatarProps = {
  name: string;
  avatar?: string;
  color: string;
  isCurrentUser?: boolean;
};

function UserAvatar({
  name,
  avatar,
  color,
  isCurrentUser,
}: Readonly<UserAvatarProps>) {
  return (
    <PersonAvatar
      ariaLabel={name}
      avatarUrl={avatar}
      className={cn(
        "size-8 border-2",
        isCurrentUser ? "" : "transition-transform hover:z-10 hover:scale-110"
      )}
      initials={avatarInitial(name, "?")}
      name={name}
      role="img"
      style={{ borderColor: color }}
    />
  );
}

export function InlinePresence() {
  return <InlinePresenceStack {...useDocSyncPeers()} />;
}

function InlinePresenceStack({ others, self: currentUser }: Readonly<Peers>) {
  const liveOthers = filterLiveOthers(others);

  if (liveOthers.length === 0) {
    return null;
  }

  const hasMoreUsers = liveOthers.length > 3;
  const displayedOthers = hasMoreUsers ? liveOthers.slice(0, 3) : liveOthers;

  return (
    <div className="flex items-center">
      {currentUser && (
        <UserAvatar
          avatar={currentUser.info.avatar}
          color={currentUser.info.color}
          isCurrentUser
          name={currentUser.info.name || "You"}
        />
      )}

      <div className="ml-2 flex -space-x-2">
        {displayedOthers.map(({ connectionId, info }) => (
          <UserAvatar
            avatar={info.avatar}
            color={info.color}
            key={connectionId}
            name={info.name || ANONYMOUS_USER_NAME}
          />
        ))}

        {hasMoreUsers && <OverflowPeers peers={liveOthers.slice(3)} />}
      </div>
    </div>
  );
}

type PresencePeer = {
  connectionId: number;
  info: { name?: string; avatar?: string; color: string };
  presence: { readOnly?: boolean };
};

function OverflowPeers({
  peers,
}: Readonly<{ peers: readonly PresencePeer[] }>) {
  return (
    <PersonOverflowChip
      accessibility={PersonOverflowChipAccessibility.Named}
      className="flex size-8 items-center justify-center rounded-full border-2 border-background bg-muted font-medium text-xs"
      people={peers.map(({ info }) => ({
        name: info.name || ANONYMOUS_USER_NAME,
      }))}
    />
  );
}
