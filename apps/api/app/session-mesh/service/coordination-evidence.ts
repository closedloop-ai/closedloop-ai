export const MeshCoordinationEvidenceKind = {
  Delivered: "delivered",
  Acknowledged: "acknowledged",
  Reply: "reply",
} as const;
export type MeshCoordinationEvidenceKind =
  (typeof MeshCoordinationEvidenceKind)[keyof typeof MeshCoordinationEvidenceKind];

export const MeshCoordinationResolution = {
  Linked: "linked",
  SameSession: "same_session",
} as const;

export const MESH_COORDINATION_METADATA_KEY = "sessionMeshCoordination";
export const MESH_COORDINATION_ORIGIN = "session-mesh";
