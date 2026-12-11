import type { RealtimeServer } from "../edge/socket-server";

export function userRoom(sub: string): string {
  return `${USER_ROOM_PREFIX}${sub}`;
}

export function orgRoom(org: string): string {
  return `${ORG_ROOM_PREFIX}${org}`;
}

export function joinRevokeRooms(io: RealtimeServer): void {
  io.on("connection", (socket) => {
    const { sub, org } = socket.data.claims;
    socket.join([userRoom(sub), orgRoom(org)]);
  });
}

const USER_ROOM_PREFIX = "user:";
const ORG_ROOM_PREFIX = "org:";
