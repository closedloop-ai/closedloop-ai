import { enumField } from "../remembered-view/field-kinds";
import type { RememberedUnitUrlCodec } from "../remembered-view/remembered-view-declaration";
import type {
  RememberedField,
  RememberedFieldKey,
  RememberedFields,
  RememberedValues,
} from "../remembered-view/remembered-view-field";

export type RememberedTabOptions<T extends string> = {
  readonly param: string;
  readonly defaultTab: T;
  readonly validTabs: readonly T[];
  readonly tabAliases?: Readonly<Record<string, T>>;
};

export function rememberedTabField<T extends string>(
  options: RememberedTabOptions<T> & { readonly unit?: string }
): RememberedField<T> {
  return enumField(options.validTabs, {
    default: options.defaultTab,
    ...(options.unit === undefined ? {} : { unit: options.unit }),
  });
}

export function rememberedTabUrlCodec<F extends RememberedFields>(
  field: RememberedFieldKey<F>,
  options: RememberedTabOptions<string>
): RememberedUnitUrlCodec<F> {
  return {
    params: [options.param],
    read: (params) => {
      const tab = resolveLinkedTab(params.get(options.param), options);
      return tab === undefined
        ? undefined
        : ({ [field]: tab } as Partial<RememberedValues<F>>);
    },
    write: (params, values) => {
      const tab = values[field];
      if (typeof tab === "string" && tab !== options.defaultTab) {
        params.set(options.param, tab);
      } else {
        params.delete(options.param);
      }
    },
  };
}

function resolveLinkedTab(
  raw: string | null,
  options: RememberedTabOptions<string>
): string | undefined {
  if (raw === null) {
    return;
  }
  if (options.validTabs.includes(raw)) {
    return raw;
  }
  const aliased = options.tabAliases?.[raw];
  return aliased !== undefined && options.validTabs.includes(aliased)
    ? aliased
    : undefined;
}
