import { z } from "zod";
import { uniqueStrings } from "./facet-list-field";
import { type RememberedField, rememberedField } from "./remembered-view-field";

type FieldOptions<T> = Omit<RememberedField<T>, "parse" | "optionsMenu"> & {
  readonly optionsMenu?: boolean;
};

export function enumField<T extends string | number>(
  values: readonly T[],
  options: FieldOptions<T>
): RememberedField<T> {
  return rememberedField<T>({
    optionsMenu: false,
    ...options,
    parse: (raw) => values.find((value) => value === raw),
  });
}

export function scalarField<T extends string | number | boolean | null>(
  kind: "string" | "number" | "boolean",
  options: FieldOptions<T> & { readonly accept?: (value: T) => boolean }
): RememberedField<T> {
  const { accept, ...rest } = options;
  return rememberedField<T>({
    optionsMenu: false,
    ...rest,
    parse: (raw) =>
      typeof raw === kind &&
      (kind !== "number" || Number.isFinite(raw)) &&
      (accept?.(raw as T) ?? true)
        ? (raw as T)
        : undefined,
  });
}

export function idListField<N extends null = never>(
  options: FieldOptions<readonly string[] | N> & {
    readonly keep?: (id: string) => boolean;
  }
): RememberedField<readonly string[] | N> {
  const { keep, ...rest } = options;
  return rememberedField<readonly string[] | N>({
    optionsMenu: false,
    ...rest,
    parse: (raw) => {
      const list = LIST.safeParse(raw);
      if (!list.success) {
        return;
      }
      const kept = uniqueStrings(list.data).filter(keep ?? (() => true));
      return kept.length === 0 && list.data.length > 0 ? undefined : kept;
    },
  });
}

const LIST = z.array(z.unknown());
