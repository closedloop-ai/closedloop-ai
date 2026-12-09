import type { RememberedViewDeclaration } from "./remembered-view-declaration";
import {
  type RememberedField,
  type RememberedFieldKey,
  type RememberedFields,
  type RememberedUniverse,
  RememberedUniverseStatus,
  type RememberedValues,
} from "./remembered-view-field";

export type RememberedStored<F extends RememberedFields> = Partial<
  Record<RememberedFieldKey<F>, unknown>
>;

export type RememberedUniverses<F extends RememberedFields> = Partial<
  Record<RememberedFieldKey<F>, RememberedUniverse>
>;

export type RememberedLinkMemory = {
  readonly selfWritten: ReadonlyMap<string, string>;
  readonly released: ReadonlyMap<string, string>;
};

export type RememberedLink<F extends RememberedFields> = {
  readonly values: Partial<RememberedValues<F>>;
  readonly heldUnits: ReadonlySet<string>;
};

export type RememberedGestureResult<F extends RememberedFields> = {
  readonly patch: RememberedStored<F>;
  readonly units: ReadonlySet<string>;
  readonly screen: RememberedValues<F>;
};

type SearchParamsReader = Pick<URLSearchParams, "get" | "getAll">;

export const EMPTY_LINK_MEMORY: RememberedLinkMemory = {
  released: new Map(),
  selfWritten: new Map(),
};

export function unitProjection<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  unit: string,
  params: Pick<URLSearchParams, "getAll">
): string {
  const codec = declaration.units?.[unit]?.url;
  if (!codec) {
    return "";
  }
  const named = codec.params.filter((param) => params.getAll(param).length);
  return named.length === 0
    ? ""
    : JSON.stringify(codec.params.map((param) => params.getAll(param)));
}

export function claimStoredUrl<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  params: Pick<URLSearchParams, "getAll">,
  stored: ReadonlyMap<string, string>,
  selfWritten: ReadonlyMap<string, string>
): Map<string, string> {
  const claimed = new Map(selfWritten);
  for (const [unit, projection] of stored) {
    if (
      projection !== "" &&
      unitProjection(declaration, unit, params) === projection
    ) {
      claimed.set(unit, projection);
    }
  }
  return claimed;
}

export function readLink<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  params: SearchParamsReader,
  memory: RememberedLinkMemory
): RememberedLink<F> {
  const values: Partial<Record<RememberedFieldKey<F>, unknown>> = {};
  const heldUnits = new Set<string>();
  for (const [unit, spec] of Object.entries(declaration.units ?? {})) {
    const projection = unitProjection(declaration, unit, params);
    if (
      !spec.url ||
      projection === "" ||
      memory.selfWritten.get(unit) === projection ||
      memory.released.get(unit) === projection
    ) {
      continue;
    }
    const linked = spec.url.read(params);
    if (!linked) {
      continue;
    }
    heldUnits.add(unit);
    Object.assign(values, linked);
  }
  return { heldUnits, values: values as Partial<RememberedValues<F>> };
}

export function storedValue<T>(
  field: RememberedField<T>,
  raw: unknown,
  universe: RememberedUniverse | undefined
): T | undefined {
  if (raw === undefined || raw === null) {
    return;
  }
  const parsed = field.parse(raw);
  if (
    parsed === undefined ||
    universe?.status !== RememberedUniverseStatus.Complete ||
    !field.fitUniverse
  ) {
    return parsed;
  }
  return field.fitUniverse(parsed, universe.members);
}

export function onScreen<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  input: {
    readonly link: RememberedLink<F>;
    readonly stored: RememberedStored<F>;
    readonly universes?: RememberedUniverses<F>;
  }
): RememberedValues<F> {
  const base = Object.fromEntries(
    declaration.fieldKeys.map((key) => [
      key,
      storedValue(
        declaration.fields[key],
        input.stored[key],
        input.universes?.[key]
      ) ?? declaration.defaults[key],
    ])
  ) as RememberedValues<F>;
  const screen: Record<string, unknown> = { ...base };
  for (const unit of input.link.heldUnits) {
    const linked = pickUnit(declaration, unit, input.link.values);
    const overlay = declaration.units?.[unit]?.url?.overlay;
    Object.assign(screen, overlay ? overlay(linked, base) : linked);
  }
  return screen as RememberedValues<F>;
}

export function gesture<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  screen: RememberedValues<F>,
  changes: Partial<RememberedValues<F>>
): RememberedGestureResult<F> {
  const next = { ...screen, ...changes };
  const units = new Set(
    declaration.fieldKeys
      .filter(
        (key) =>
          Object.hasOwn(changes, key) &&
          JSON.stringify(changes[key]) !== JSON.stringify(screen[key])
      )
      .map((key) => declaration.unitOf[key])
  );
  const patch: Record<string, unknown> = {};
  for (const unit of units) {
    for (const key of declaration.unitFields.get(unit) ?? []) {
      patch[key] = next[key];
    }
  }
  return { patch: patch as RememberedStored<F>, screen: next, units };
}

export function adopt<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  input: {
    readonly link: RememberedLink<F>;
    readonly universes?: RememberedUniverses<F>;
  },
  incoming: RememberedStored<F>
): {
  readonly patch: RememberedStored<F>;
  readonly screen: RememberedValues<F>;
} {
  return {
    patch: {},
    screen: onScreen(declaration, { ...input, stored: incoming }),
  };
}

export function reset<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  screen: RememberedValues<F>
): RememberedGestureResult<F> {
  const covered = declaration.fieldKeys.filter(
    (key) => declaration.fields[key].optionsMenu
  );
  const patch: Record<string, unknown> = {};
  const next: Record<string, unknown> = { ...screen };
  for (const key of covered) {
    patch[key] = null;
    next[key] = declaration.defaults[key];
  }
  return {
    patch: patch as RememberedStored<F>,
    screen: next as RememberedValues<F>,
    units: new Set(covered.map((key) => declaration.unitOf[key])),
  };
}

export function mirrorParams<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  screen: RememberedValues<F>,
  params: URLSearchParams,
  overrides?: Partial<RememberedValues<F>>
): ReadonlyMap<string, string> {
  const written = { ...screen, ...overrides };
  const projections = new Map<string, string>();
  for (const [unit, spec] of Object.entries(declaration.units ?? {})) {
    if (!spec.url) {
      continue;
    }
    spec.url.write(params, written);
    projections.set(unit, unitProjection(declaration, unit, params));
  }
  return projections;
}

export function urlLagsScreen<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  params: Pick<URLSearchParams, "getAll">,
  screen: RememberedValues<F>,
  heldUnits: ReadonlySet<string>,
  linked: RememberedValues<F> = screen
): boolean {
  const shown = mirrorParams(declaration, linked, new URLSearchParams());
  const own =
    linked === screen
      ? shown
      : mirrorParams(declaration, screen, new URLSearchParams());
  for (const [unit, projection] of shown) {
    const named = unitProjection(declaration, unit, params);
    const filledIn = named === "" && projection !== own.get(unit);
    const lags =
      heldUnits.size === 0
        ? named !== projection
        : named !== projection &&
          (filledIn || (named !== "" && !heldUnits.has(unit)));
    if (lags) {
      return true;
    }
  }
  return false;
}

export function isListRoute(path: string, route: string): boolean {
  const at = path.length - route.length;
  return (
    path.endsWith(route) && (at === 0 || path.lastIndexOf("/", at - 1) === 0)
  );
}

function pickUnit<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  unit: string,
  values: Partial<RememberedValues<F>>
): Partial<RememberedValues<F>> {
  const picked: Partial<Record<RememberedFieldKey<F>, unknown>> = {};
  for (const key of declaration.unitFields.get(unit) ?? []) {
    if (Object.hasOwn(values, key)) {
      picked[key] = values[key];
    }
  }
  return picked as Partial<RememberedValues<F>>;
}

export const LIST_RANGE_PARAM = "range";
