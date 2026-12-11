import { parseDocumentRoomId } from "@repo/realtime-contract/document-room";

// biome-ignore lint/performance/noBarrelFile: re-export shim — the room-id helpers moved to `@repo/realtime-contract/document-room` (ISS-12502). `useEditorSession` still imports this path because Storybook aliases it (apps/storybook/.storybook/collaboration-room-utils-mock.ts) and cannot alias the exported contract subpath (ISS-13485 guard).
export {
  generateDocumentRoomId,
  parseDocumentRoomId,
  ROOM_NAMESPACES,
  RoomNamespace,
} from "@repo/realtime-contract/document-room";

/**
 * @deprecated Use `parseDocumentRoomId` instead.
 */
export const parseArtifactRoomId = parseDocumentRoomId;
