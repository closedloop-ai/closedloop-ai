export const HOST_CAPABILITY = "host-capability" as const;

export const PRESENTATION = "presentation" as const;

export type SurfaceCapabilityKind =
  | typeof HOST_CAPABILITY
  | typeof PRESENTATION;

export type OptionalPropKeys<T> = {
  [K in keyof T]-?: object extends Pick<T, K> ? K : never;
}[keyof T];

export type SurfaceCapabilityKinds<T> = Record<
  OptionalPropKeys<T>,
  SurfaceCapabilityKind
>;
