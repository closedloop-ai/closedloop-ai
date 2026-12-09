import type { RememberedUnitUrlCodec } from "./remembered-view-declaration";
import type {
  RememberedFieldKey,
  RememberedFields,
  RememberedValues,
} from "./remembered-view-field";

export function paramCodec<
  F extends RememberedFields,
  K extends RememberedFieldKey<F>,
>(
  field: K,
  param: string,
  spell: {
    readonly read: (raw: string) => RememberedValues<F>[K] | undefined;
    readonly write: (value: RememberedValues<F>[K]) => string | undefined;
  }
): RememberedUnitUrlCodec<F> {
  return {
    params: [param],
    read: (params) => {
      const raw = params.get(param);
      const value = raw === null ? undefined : spell.read(raw);
      return value === undefined
        ? undefined
        : ({ [field]: value } as Partial<RememberedValues<F>>);
    },
    write: (params, values) => {
      const spelled = spell.write(values[field]);
      if (spelled === undefined) {
        params.delete(param);
      } else {
        params.set(param, spelled);
      }
    },
  };
}
