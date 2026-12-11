import {
  ROOM_NAMESPACES as REAL_ROOM_NAMESPACES,
  RoomNamespace as RealRoomNamespace,
  parseArtifactRoomId as realParseArtifactRoomId,
  parseDocumentRoomId as realParseDocumentRoomId,
} from "../../../packages/collaboration/shared/room-utils";

export const parseArtifactRoomId = realParseArtifactRoomId;
export const parseDocumentRoomId = realParseDocumentRoomId;
export const ROOM_NAMESPACES = REAL_ROOM_NAMESPACES;
export const RoomNamespace = RealRoomNamespace;
export type RoomNamespace = RealRoomNamespace;

export function generateDocumentRoomId(
  _organizationId: string,
  _slug: string
): string {
  return "";
}
