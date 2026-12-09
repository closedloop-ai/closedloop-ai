export const ServerFeatureFlagKind = {
  Grant: "grant",
  Restriction: "restriction",
} as const;
export type ServerFeatureFlagKind =
  (typeof ServerFeatureFlagKind)[keyof typeof ServerFeatureFlagKind];

export type ServerFeatureFlag<Key extends string = string> = {
  readonly key: Key;
  readonly kind: ServerFeatureFlagKind;
};

export type GrantFeatureFlag<Key extends string = string> = {
  readonly key: Key;
  readonly kind: typeof ServerFeatureFlagKind.Grant;
};

export type RestrictionFeatureFlag<Key extends string = string> = {
  readonly key: Key;
  readonly kind: typeof ServerFeatureFlagKind.Restriction;
};

export function defineGrantFlag<Key extends string>(
  key: Key
): GrantFeatureFlag<Key> {
  return { key, kind: ServerFeatureFlagKind.Grant };
}

export function defineRestrictionFlag<Key extends string>(
  key: Key
): RestrictionFeatureFlag<Key> {
  return { key, kind: ServerFeatureFlagKind.Restriction };
}
