import {
  generateDocumentRoomId,
  parseDocumentRoomId,
} from "@repo/realtime-contract/document-room";
import { z } from "zod";

export type CanonicalDocumentRoom = { organizationId: string; slug: string };

export function parseCanonicalDocumentRoom(
  name: string
): CanonicalDocumentRoom | null {
  let room: CanonicalDocumentRoom;
  try {
    room = parseDocumentRoomId(name);
  } catch {
    return null;
  }
  return ORGANIZATION_ID.safeParse(room.organizationId).success &&
    generateDocumentRoomId(room.organizationId, room.slug) === name
    ? room
    : null;
}

const ORGANIZATION_ID = z.guid();
