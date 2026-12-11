import { z } from "zod";
import {
  defineRememberedView,
  type RememberedViewDeclaration,
} from "../remembered-view/remembered-view-declaration";
import {
  type RememberedField,
  rememberedField,
} from "../remembered-view/remembered-view-field";
import type { SortDirection } from "./table-utils";

export type RememberedSort = {
  readonly column: string;
  readonly direction: SortDirection;
} | null;

export type TableSortRememberedViewOptions = {
  readonly paramPrefix?: string;
  readonly defaultDirection: SortDirection;
  readonly linkAliases?: {
    readonly column: string;
    readonly direction: string;
    readonly columns?: Readonly<Record<string, string>>;
  };
  readonly route?: string;
};

type TableSortFields = {
  readonly sort: RememberedField<RememberedSort>;
};

export type TableSortRememberedView =
  RememberedViewDeclaration<TableSortFields>;

const STORED_SORT_SCHEMA = z.object({
  column: z.string().min(1),
  direction: z.enum(["asc", "desc"]),
});

const DECLARATIONS = new Map<string, TableSortRememberedView>();
const MAX_DECLARATIONS = 64;

export function tableSortRememberedView(
  options: TableSortRememberedViewOptions
): TableSortRememberedView {
  const identity = JSON.stringify(options);
  const cached = DECLARATIONS.get(identity);
  if (cached) {
    return cached;
  }
  const declaration = buildDeclaration(options);
  if (DECLARATIONS.size >= MAX_DECLARATIONS) {
    DECLARATIONS.delete(DECLARATIONS.keys().next().value ?? "");
  }
  DECLARATIONS.set(identity, declaration);
  return declaration;
}

function buildDeclaration(
  options: TableSortRememberedViewOptions
): TableSortRememberedView {
  const prefix = options.paramPrefix ?? "";
  const columnParam = `${prefix}sortBy`;
  const directionParam = `${prefix}sortDir`;
  const aliases = options.linkAliases;
  const linkDirection = (raw: string | null): SortDirection =>
    raw === "asc" || raw === "desc" ? raw : options.defaultDirection;
  return defineRememberedView({
    fields: {
      sort: rememberedField<RememberedSort>({
        default: null,
        optionsMenu: false,
        parse: (raw) => {
          const parsed = STORED_SORT_SCHEMA.safeParse(raw);
          return parsed.success ? parsed.data : undefined;
        },
      }),
    },
    id: ["table-sort", options.route, prefix, aliases?.column]
      .filter(Boolean)
      .join(":"),
    keyPrefix: "",
    route: options.route,
    units: {
      sort: {
        url: {
          params: aliases
            ? [columnParam, directionParam, aliases.column, aliases.direction]
            : [columnParam, directionParam],
          read: (params) => {
            const column = params.get(columnParam);
            if (column) {
              return {
                sort: {
                  column,
                  direction: linkDirection(params.get(directionParam)),
                },
              };
            }
            const aliased = aliases ? params.get(aliases.column) : null;
            if (aliases && aliased) {
              return {
                sort: {
                  column:
                    aliases.columns && Object.hasOwn(aliases.columns, aliased)
                      ? aliases.columns[aliased]
                      : aliased,
                  direction: linkDirection(params.get(aliases.direction)),
                },
              };
            }
            return;
          },
          write: (params, values) => {
            params.delete(columnParam);
            params.delete(directionParam);
            if (aliases) {
              params.delete(aliases.column);
              params.delete(aliases.direction);
            }
            if (values.sort) {
              params.set(columnParam, values.sort.column);
              params.set(directionParam, values.sort.direction);
            }
          },
        },
      },
    },
  });
}
