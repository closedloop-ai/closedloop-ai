export const GeneratePrdEndpointRemoval = {
  Message: "PRD generation is no longer available",
  Code: "generate_prd_removed",
} as const;
export type GeneratePrdEndpointRemoval =
  (typeof GeneratePrdEndpointRemoval)[keyof typeof GeneratePrdEndpointRemoval];

export const LoopsEndpointRemoval = {
  Message: "This feature is no longer available.",
  Code: "loops_removed",
} as const;
export type LoopsEndpointRemoval =
  (typeof LoopsEndpointRemoval)[keyof typeof LoopsEndpointRemoval];

export const RoutinesEndpointRemoval = {
  Message: LoopsEndpointRemoval.Message,
  Code: "routines_removed",
} as const;
export type RoutinesEndpointRemoval =
  (typeof RoutinesEndpointRemoval)[keyof typeof RoutinesEndpointRemoval];
