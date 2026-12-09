import { z } from "zod";
import {
  type RememberedFieldKey,
  type RememberedFields,
  RememberedRecordSlot,
  type RememberedValues,
} from "./remembered-view-field";

export type RememberedUnitUrlCodec<F extends RememberedFields> = {
  readonly params: readonly string[];
  read(
    params: Pick<URLSearchParams, "get" | "getAll">
  ): Partial<RememberedValues<F>> | undefined;
  write(params: URLSearchParams, values: RememberedValues<F>): void;
  overlay?(
    linked: Partial<RememberedValues<F>>,
    base: RememberedValues<F>
  ): Partial<RememberedValues<F>>;
};

export type RememberedUnit<F extends RememberedFields> = {
  readonly url?: RememberedUnitUrlCodec<F>;
};

export type RememberedViewSpec<F extends RememberedFields> = {
  readonly id: string;
  readonly keyPrefix: string;
  readonly route?: string;
  readonly fields: F;
  readonly units?: Readonly<Record<string, RememberedUnit<F>>>;
};

export type RememberedRecordExtras<F extends RememberedFields> = Partial<
  Record<RememberedFieldKey<F>, unknown>
>;

export type RememberedSchemaShape = Readonly<
  Record<string, z.ZodOptional<z.ZodUnknown>>
>;

export type RememberedViewDeclaration<F extends RememberedFields> =
  RememberedViewSpec<F> & {
    readonly defaults: RememberedValues<F>;
    readonly fieldKeys: readonly RememberedFieldKey<F>[];
    readonly unitOf: Readonly<Record<RememberedFieldKey<F>, string>>;
    readonly unitFields: ReadonlyMap<string, readonly RememberedFieldKey<F>[]>;
    readonly ownedParams: readonly string[];
    readonly schemaShape: RememberedSchemaShape;
  };

export function defineRememberedView<F extends RememberedFields>(
  spec: RememberedViewSpec<F>
): RememberedViewDeclaration<F> {
  const fieldKeys = Object.keys(spec.fields) as RememberedFieldKey<F>[];
  const unitOf = Object.fromEntries(
    fieldKeys.map((key) => [key, spec.fields[key].unit ?? key])
  ) as Record<RememberedFieldKey<F>, string>;
  const unitFields = new Map<string, RememberedFieldKey<F>[]>();
  for (const key of fieldKeys) {
    const unit = unitOf[key];
    unitFields.set(unit, [...(unitFields.get(unit) ?? []), key]);
  }
  for (const unit of Object.keys(spec.units ?? {})) {
    if (!unitFields.has(unit)) {
      throw new Error(
        `remembered view "${spec.id}" declares unit "${unit}" that no field belongs to`
      );
    }
  }
  const defaults = Object.fromEntries(
    fieldKeys.map((key) => [key, spec.fields[key].default])
  ) as RememberedValues<F>;
  const ownedParams = Object.values(spec.units ?? {}).flatMap(
    (unit) => unit.url?.params ?? []
  );
  const schemaShape = Object.fromEntries(
    fieldKeys
      .filter(
        (key) =>
          (spec.fields[key].slot ?? RememberedRecordSlot.Extras) ===
          RememberedRecordSlot.Extras
      )
      .map((key) => [key, z.unknown().optional()])
  );
  return {
    ...spec,
    defaults,
    fieldKeys,
    ownedParams,
    schemaShape,
    unitFields,
    unitOf,
  };
}
