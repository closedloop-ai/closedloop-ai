import { GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH } from "@repo/design-system/lib/grid-table-v2-responsive";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { stubResponsiveNarrowViewport } from "../../../test/mocks/responsive-narrow-viewport";
import type { RememberedViewDeclaration } from "../remembered-view-declaration";
import type {
  RememberedFields,
  RememberedValues,
} from "../remembered-view-field";

export type RememberedOptionsMenuProbe = {
  readonly Page: ComponentType;

  readonly triggers: readonly string[];

  readonly narrowTriggers?: readonly string[];
};

const RESET_VIEW = "Reset view";
const CONTROL_SELECTOR = [
  "switch",
  "radio",
  "menuitemradio",
  "menuitemcheckbox",
]
  .map((role) => `[role="${role}"]`)
  .join(",");

type MenuIo = {
  readonly mount: () => () => void;

  readonly stored: () => object;

  readonly seedSamples: () => void;
};

export type OptionsMenuReading = {
  readonly trigger: string;

  readonly movedOutsideMenu: readonly string[];

  readonly unitsNotOffered: readonly string[];
  readonly offersReset: boolean;

  readonly afterReset: {
    readonly menu: Record<string, unknown>;
    readonly kept: Record<string, unknown>;
  };
};

export async function readOptionsMenu<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  probe: RememberedOptionsMenuProbe,
  io: MenuIo
): Promise<OptionsMenuReading[]> {
  const restoreLayout = installLayoutStubs();
  try {
    const readings: OptionsMenuReading[] = [];
    for (const trigger of probe.triggers) {
      const restoreLayoutWidth = probe.narrowTriggers?.includes(trigger)
        ? installNarrowLayout()
        : undefined;
      try {
        readings.push(await readMenu(trigger, declaration, io));
      } finally {
        restoreLayoutWidth?.();
      }
    }
    return readings;
  } finally {
    restoreLayout();
  }
}

export function expectedOptionsMenu<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  probe: RememberedOptionsMenuProbe,
  samples: RememberedValues<F>
): OptionsMenuReading[] {
  const { keptFields, menuFields } = menuSplit(declaration);
  return probe.triggers.map((trigger) => ({
    afterReset: {
      kept: pick(samples, keptFields),
      menu: pick(declaration.defaults, menuFields),
    },
    movedOutsideMenu: [],
    offersReset: true,
    trigger,
    unitsNotOffered: [],
  }));
}

async function readMenu<F extends RememberedFields>(
  trigger: string,
  declaration: RememberedViewDeclaration<F>,
  io: MenuIo
): Promise<OptionsMenuReading> {
  const { keptFields, menuFields } = menuSplit(declaration);
  localStorage.clear();
  const moved = await driveEveryControl(trigger, io, declaration);
  const units = [
    ...new Set(menuFields.map((key) => Reflect.get(declaration.unitOf, key))),
  ];

  localStorage.clear();
  io.seedSamples();
  const unmount = io.mount();
  const menu = await openMenu(trigger);

  const reset = [...menu.querySelectorAll<HTMLElement>("*")]
    .filter((element) => element.textContent?.trim() === RESET_VIEW)
    .at(-1);
  act(() => {
    if (reset) {
      fireEvent.click(reset);
    }
  });
  const stored = io.stored();
  unmount();
  return {
    afterReset: {
      kept: pick(stored, keptFields),

      menu: Object.fromEntries(
        menuFields.map((field) => [
          field,
          Reflect.get(stored, field) ??
            Reflect.get(declaration.defaults, field),
        ])
      ),
    },
    movedOutsideMenu: moved.filter((key) => !menuFields.includes(key)),
    offersReset: reset !== undefined,
    trigger,
    unitsNotOffered: units.filter(
      (unit) =>
        !(declaration.unitFields.get(unit) ?? []).some((field) =>
          moved.includes(field)
        )
    ),
  };
}

function menuSplit<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>
): { menuFields: string[]; keptFields: string[] } {
  const keys: readonly string[] = declaration.fieldKeys;
  const menuFields = keys.filter(
    (key) => Reflect.get(declaration.fields, key).optionsMenu
  );
  return {
    keptFields: keys.filter((key) => !menuFields.includes(key)),
    menuFields,
  };
}

async function driveEveryControl<F extends RememberedFields>(
  trigger: string,
  io: MenuIo,
  declaration: RememberedViewDeclaration<F>
): Promise<string[]> {
  const keys: readonly string[] = declaration.fieldKeys;
  const restored = (stored: object, key: string) => {
    const raw = Reflect.get(stored, key);
    const fallback = Reflect.get(declaration.defaults, key);
    return JSON.stringify(
      raw === undefined || raw === null
        ? fallback
        : (Reflect.get(declaration.fields, key).parse(raw) ?? fallback)
    );
  };
  const unmount = io.mount();
  const moved = new Set<string>();
  const visited = new Set<string>();
  for (;;) {
    const menu = await openMenu(trigger);
    const next = controlsOf(menu)
      .reverse()
      .find(([key]) => !visited.has(key));
    if (!next) {
      break;
    }
    visited.add(next[0]);
    const before = io.stored();
    act(() => {
      fireEvent.click(next[1]);
    });
    const after = io.stored();
    for (const key of keys) {
      if (restored(before, key) !== restored(after, key)) {
        moved.add(key);
      }
    }
  }
  unmount();
  return [...moved];
}

async function openMenu(trigger: string): Promise<HTMLElement> {
  const open = openContainer();
  if (open) {
    return open;
  }
  const button = screen.getAllByRole("button", { name: trigger })[0];
  if (!button) {
    throw new Error(`no ${trigger} button`);
  }

  act(() => {
    fireEvent.pointerDown(button, {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
  });
  if (!openContainer()) {
    act(() => {
      fireEvent.click(button);
    });
  }
  return await waitFor(() => {
    const container = openContainer();
    if (!container) {
      throw new Error(`${trigger} did not open`);
    }
    return container;
  });
}

function openContainer(): HTMLElement | null {
  return screen.queryByRole("menu") ?? screen.queryByRole("dialog");
}

function controlsOf(menu: HTMLElement): [string, HTMLElement][] {
  const seen = new Map<string, number>();
  return [...menu.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)].map(
    (control) => {
      const row = control.closest("label,[role='menuitem']") ?? control;
      const name = `${control.getAttribute("role")}:${row.textContent ?? ""}`;
      const count = seen.get(name) ?? 0;
      seen.set(name, count + 1);
      return [`${name}#${count}`, control];
    }
  );
}

function installLayoutStubs(): () => void {
  const installed: (() => void)[] = [];
  if (globalThis.ResizeObserver === undefined) {
    globalThis.ResizeObserver = class {
      disconnect() {
        return;
      }
      observe() {
        return;
      }
      unobserve() {
        return;
      }
    };
    installed.push(() => Reflect.deleteProperty(globalThis, "ResizeObserver"));
  }
  for (const method of [
    "hasPointerCapture",
    "releasePointerCapture",
    "setPointerCapture",
  ] as const) {
    if (!Object.hasOwn(Element.prototype, method)) {
      Object.defineProperty(Element.prototype, method, {
        configurable: true,
        value: () => false,
        writable: true,
      });
      installed.push(() => Reflect.deleteProperty(Element.prototype, method));
    }
  }
  return () => {
    for (const restore of installed) {
      restore();
    }
  };
}

/**
 * Drives phone width for both viewport-based and container-measured toolbars.
 */
function installNarrowLayout(): () => void {
  const viewport = stubResponsiveNarrowViewport(true);
  const previous = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "getBoundingClientRect"
  );
  Object.defineProperty(Element.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () =>
      DOMRect.fromRect({ width: GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH }),
    writable: true,
  });
  return () => {
    viewport.restore();
    if (previous) {
      Object.defineProperty(
        Element.prototype,
        "getBoundingClientRect",
        previous
      );
    } else {
      Reflect.deleteProperty(Element.prototype, "getBoundingClientRect");
    }
  };
}

function pick(values: object, fields: readonly string[]) {
  return Object.fromEntries(
    fields.map((field) => [field, Reflect.get(values, field)])
  );
}
