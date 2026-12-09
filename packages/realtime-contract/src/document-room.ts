export const RoomNamespace = {
  Artifact: "artifact",
  Document: "document",
} as const;
export type RoomNamespace = (typeof RoomNamespace)[keyof typeof RoomNamespace];

export const ROOM_NAMESPACES: readonly RoomNamespace[] =
  Object.values(RoomNamespace);

export function generateDocumentRoomId(
  organizationId: string,
  slug: string
): string {
  return `${organizationId}:${RoomNamespace.Artifact}:${slug}`;
}

export function parseDocumentRoomId(roomId: string): {
  organizationId: string;
  slug: string;
} {
  const parts = roomId.split(":");

  if (
    parts.length !== 3 ||
    !ROOM_NAMESPACES.some((namespace) => namespace === parts[1])
  ) {
    throw new Error("Invalid room ID format");
  }

  return {
    organizationId: parts[0],
    slug: parts[2],
  };
}
