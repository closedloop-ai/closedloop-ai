export const RememberedUniverseStatus = {
  Complete: "complete",
  Failed: "failed",
  Partial: "partial",
  Pending: "pending",
} as const;
export type RememberedUniverseStatus =
  (typeof RememberedUniverseStatus)[keyof typeof RememberedUniverseStatus];

export type RememberedUniverse = {
  readonly status: RememberedUniverseStatus;
  readonly members: ReadonlySet<string>;
};

export const RememberedRecordSlot = {
  Extras: "extras",
  PageSize: "pageSize",
} as const;
export type RememberedRecordSlot =
  (typeof RememberedRecordSlot)[keyof typeof RememberedRecordSlot];

export type RememberedLegacySource = {
  readonly suffix: string;
  readonly envelope: boolean;
};

export type RememberedField<T> = {
  readonly default: T;
  parse(raw: unknown): T | undefined;
  readonly unit?: string;
  readonly optionsMenu: boolean;
  fitUniverse?(value: T, members: ReadonlySet<string>): T | undefined;
  readonly legacy?: RememberedLegacySource;
  readonly slot?: RememberedRecordSlot;
};

export type RememberedFields = Readonly<
  Record<string, RememberedField<unknown>>
>;

export type RememberedFieldValue<F> =
  F extends RememberedField<infer T> ? T : never;

export type RememberedValues<F extends RememberedFields> = {
  readonly [K in keyof F]: RememberedFieldValue<F[K]>;
};

export type RememberedFieldKey<F extends RememberedFields> = keyof F & string;

export function rememberedField<T>(
  field: RememberedField<T>
): RememberedField<T> {
  return field;
}
