"use client";

import {
  useNoPath,
  useNoSearchParams,
} from "@repo/navigation/inert-navigation";
import { useNavigationAdapterOptional } from "@repo/navigation/provider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuthoritativeSearchParams } from "../hooks/use-authoritative-search-params";
import type { RememberedViewDeclaration } from "./remembered-view-declaration";
import type {
  RememberedFieldKey,
  RememberedFields,
  RememberedValues,
} from "./remembered-view-field";
import {
  claimStoredUrl,
  EMPTY_LINK_MEMORY,
  gesture,
  isListRoute,
  mirrorParams,
  onScreen,
  type RememberedGestureResult,
  type RememberedUniverses,
  readLink,
  reset as resetPolicy,
  unitProjection,
  urlLagsScreen,
} from "./remembered-view-policy";
import type { RememberedViewStore } from "./remembered-view-stores";

type FieldSetters<F extends RememberedFields> = {
  readonly [K in RememberedFieldKey<F> as `set${Capitalize<K>}`]: (
    value: RememberedValues<F>[K]
  ) => boolean;
};

export type RememberedView<F extends RememberedFields> = FieldSetters<F> & {
  readonly value: RememberedValues<F>;
  readonly apply: (changes: Partial<RememberedValues<F>>) => boolean;
  readonly reset: () => void;
  readonly writeParams: (
    params: URLSearchParams,
    overrides?: (value: RememberedValues<F>) => Partial<RememberedValues<F>>
  ) => void;
  readonly isReady: boolean;
  readonly isUrlBehind: boolean;
  readonly linkedFormLags?: () => boolean;
  readonly route?: string;
};

export function useRememberedView<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  options: {
    readonly store: RememberedViewStore<F>;
    readonly universes?: RememberedUniverses<F>;
    readonly linked?: (
      value: RememberedValues<F>
    ) => Partial<RememberedValues<F>>;
  }
): RememberedView<F> {
  const { linked, store, universes } = options;
  const adapter = useNavigationAdapterOptional();
  const readPath = adapter?.usePathValue ?? useNoPath;
  const readParams = adapter?.useSearchParamsSnapshot ?? useNoSearchParams;
  const path = readPath();
  const params = useAuthoritativeSearchParams(readParams(), path);

  const selfWritten = useRef(new Map<string, string>());
  const [released, setReleased] = useState<ReadonlyMap<string, string>>(
    EMPTY_LINK_MEMORY.released
  );
  const storedProjections = useMemo(() => {
    const stored = onScreen(declaration, {
      link: { heldUnits: new Set(), values: {} },
      stored: store.stored,
      universes,
    });
    return mirrorParams(
      declaration,
      stored,
      new URLSearchParams(),
      linked?.(stored)
    );
  }, [declaration, linked, store.stored, universes]);
  const claimedAt = useRef<string | undefined>(undefined);
  const link = useMemo(() => {
    const at = store.isReady ? params.toString() : undefined;
    if (at !== undefined && at !== claimedAt.current) {
      selfWritten.current = claimStoredUrl(
        declaration,
        params,
        storedProjections,
        selfWritten.current
      );
    }
    claimedAt.current = at;
    const linkable =
      declaration.route === undefined || isListRoute(path, declaration.route);
    return readLink(declaration, linkable ? params : NO_LINK_PARAMS, {
      released,
      selfWritten: selfWritten.current,
    });
  }, [declaration, params, path, released, storedProjections, store.isReady]);
  useEffect(() => {
    setReleased((previous) => {
      const kept = [...previous].filter(
        ([unit, projection]) =>
          unitProjection(declaration, unit, params) === projection
      );
      return kept.length === previous.size ? previous : new Map(kept);
    });
  }, [declaration, params]);
  const value = useMemo(
    () => onScreen(declaration, { link, stored: store.stored, universes }),
    [declaration, link, store.stored, universes]
  );

  const latest = useRef({ held: link.heldUnits, params, value });
  latest.current = { held: link.heldUnits, params, value };

  const { write } = store;
  const commit = useCallback(
    (result: RememberedGestureResult<F>) => {
      const held = new Set(latest.current.held);
      for (const unit of result.units) {
        held.delete(unit);
      }
      latest.current = { ...latest.current, held, value: result.screen };
      const current = latest.current.params;
      setReleased((previous) => {
        const next = new Map(previous);
        for (const unit of result.units) {
          next.set(unit, unitProjection(declaration, unit, current));
        }
        return next;
      });
      write(result.patch);
    },
    [declaration, write]
  );

  const apply = useCallback(
    (changes: Partial<RememberedValues<F>>) => {
      const result = gesture(declaration, latest.current.value, changes);
      if (result.units.size === 0) {
        return false;
      }
      commit(result);
      return true;
    },
    [commit, declaration]
  );
  const { resetOptionsMenu } = store;
  const reset = useCallback(() => {
    commit(resetPolicy(declaration, latest.current.value));
    resetOptionsMenu?.();
  }, [commit, declaration, resetOptionsMenu]);
  const writeParams = useCallback(
    (
      target: URLSearchParams,
      overrides?: (value: RememberedValues<F>) => Partial<RememberedValues<F>>
    ) => {
      const shown = latest.current.value;
      const resolved: Partial<RememberedValues<F>> = {
        ...(linked?.(shown) ?? NO_OVERRIDES),
        ...(overrides?.(shown) ?? NO_OVERRIDES),
      };
      const written = mirrorParams(declaration, shown, target, resolved);
      for (const [unit, projection] of written) {
        if (!latest.current.held.has(unit)) {
          selfWritten.current.set(unit, projection);
        }
      }
    },
    [declaration, linked]
  );

  const setters = useMemo(() => {
    const built: Record<string, (next: unknown) => boolean> = {};
    for (const key of declaration.fieldKeys) {
      built[setterName(key)] = (next) =>
        apply({ [key]: next } as Partial<RememberedValues<F>>);
    }
    return built as FieldSetters<F>;
  }, [apply, declaration]);

  const onRoute =
    declaration.route === undefined || isListRoute(path, declaration.route);
  const behind =
    onRoute && urlLagsScreen(declaration, params, value, link.heldUnits);
  const linkedFormLags = useCallback(
    () =>
      linked !== undefined &&
      onRoute &&
      urlLagsScreen(declaration, params, value, link.heldUnits, {
        ...value,
        ...linked(value),
      }),
    [declaration, link.heldUnits, linked, onRoute, params, value]
  );
  return useMemo(
    () => ({
      ...setters,
      apply,
      isReady: store.isReady,
      isUrlBehind: behind,
      linkedFormLags,
      reset,
      route: declaration.route,
      value,
      writeParams,
    }),
    [
      apply,
      behind,
      declaration.route,
      linkedFormLags,
      reset,
      setters,
      store.isReady,
      value,
      writeParams,
    ]
  );
}

export function useRememberedViewUrlMirror(
  view: Pick<
    RememberedView<RememberedFields>,
    "isReady" | "isUrlBehind" | "linkedFormLags"
  >,
  writeList: () => void
): void {
  const { isReady, isUrlBehind, linkedFormLags } = view;
  useEffect(() => {
    if (isReady && (isUrlBehind || linkedFormLags?.())) {
      writeList();
    }
  }, [isReady, isUrlBehind, linkedFormLags, writeList]);
}

const NO_LINK_PARAMS = new URLSearchParams();
const NO_OVERRIDES = {};

function setterName(key: string): string {
  return `set${key.charAt(0).toUpperCase()}${key.slice(1)}`;
}
