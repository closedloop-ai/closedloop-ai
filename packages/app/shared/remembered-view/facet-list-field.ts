import { z } from "zod";
import { type RememberedField, rememberedField } from "./remembered-view-field";

export type ListKey<T> = {
  [K in keyof T]: T[K] extends readonly string[] ? K : never;
}[keyof T] &
  string;

export type OfferedValues = { has(value: string): boolean };

export function rosterMember<T>(
  facet: NoInfer<ListKey<T>>,
  id: string
): string {
  return `${facet}:${id}`;
}

export function rosterCoverage<T>(facet: NoInfer<ListKey<T>>): string {
  return `${facet}:*`;
}

export function facetListField<T extends object>(options: {
  readonly default: T;
  readonly facets: readonly ListKey<T>[];
  readonly closed?: Partial<Record<ListKey<T>, OfferedValues>>;
  readonly rosters?: readonly ListKey<T>[];
  readonly scalars?: (
    read: (key: keyof T & string) => unknown,
    into: T
  ) => void;
  readonly isActive?: (value: T) => boolean;
  readonly optionsMenu?: boolean;
  readonly unit?: string;
}): RememberedField<T> {
  const list = (value: T, key: ListKey<T>) => value[key] as readonly string[];
  const isActive =
    options.isActive ??
    ((value: T) => options.facets.some((key) => list(value, key).length > 0));
  const settle = (value: T) => (isActive(value) ? value : options.default);
  return rememberedField<T>({
    default: options.default,
    fitUniverse: (value, members) => {
      const fitted: T = { ...value };
      let narrowed = false;
      for (const facet of options.rosters ?? []) {
        if (!members.has(rosterCoverage<T>(facet))) {
          continue;
        }
        const kept = list(value, facet).filter((id) =>
          members.has(rosterMember<T>(facet, id))
        );
        narrowed ||= kept.length < list(value, facet).length;
        fitted[facet] = kept as T[typeof facet];
      }
      return narrowed ? settle(fitted) : value;
    },
    optionsMenu: options.optionsMenu ?? false,
    parse: (raw) => {
      const record = RECORD.safeParse(raw);
      if (!record.success) {
        return;
      }
      const parsed: T = { ...options.default };
      for (const key of options.facets) {
        parsed[key] = parseFacetList(
          record.data[key],
          options.closed?.[key]
        ) as T[typeof key];
      }
      options.scalars?.((key) => record.data[key], parsed);
      return settle(parsed);
    },
    unit: options.unit,
  });
}

export function uniqueStrings(values: readonly unknown[]): string[] {
  return [
    ...new Set(
      values.filter(
        (entry): entry is string => typeof entry === "string" && entry !== ""
      )
    ),
  ];
}

function parseFacetList(raw: unknown, offered?: OfferedValues): string[] {
  const parsed = LIST.safeParse(raw);
  if (!parsed.success) {
    return [];
  }
  const values = uniqueStrings(parsed.data);
  return offered === undefined
    ? values
    : values.filter((value) => offered.has(value));
}

const RECORD = z.record(z.string(), z.unknown());
const LIST = z.array(z.unknown());
