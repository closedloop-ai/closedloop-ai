import { useNavigation } from "@repo/navigation/use-navigation";
import { act, render, renderHook } from "@testing-library/react";
import { type ComponentType, createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RememberedViewDeclaration } from "../remembered-view-declaration";
import {
  type RememberedFieldKey,
  type RememberedFields,
  RememberedRecordSlot,
  RememberedUniverseStatus,
  type RememberedValues,
} from "../remembered-view-field";
import {
  mirrorParams,
  type RememberedStored,
  type RememberedUniverses,
  unitProjection,
} from "../remembered-view-policy";
import { ContractTree } from "./contract-providers";
import {
  expectedOptionsMenu,
  type RememberedOptionsMenuProbe,
  readOptionsMenu,
} from "./options-menu-probe";

export type ContractIdentity = {
  readonly userId: string;
  readonly orgId: string;
};

export type ContractSurface<F extends RememberedFields> = {
  readonly value: RememberedValues<F>;
  readonly isReady: boolean;
  readonly set: <K extends RememberedFieldKey<F>>(
    field: K,
    value: RememberedValues<F>[K]
  ) => void;
  readonly reset?: () => void;
  readonly storeWrites?: () => number;
};

export type ContractNavigationHost = {
  readonly name: string;
  readonly home: string;
  readonly elsewhere: string;
  open(
    search: string,
    path?: string
  ): {
    readonly Wrapper: ComponentType<{ children: ReactNode }>;
    readonly search: () => string;
    readonly canGoBack: () => boolean;
  };
};

export type RememberedViewContractHarness<F extends RememberedFields> = {
  readonly useSurface: (
    universes?: RememberedUniverses<F>
  ) => ContractSurface<F>;
  readonly Providers: ComponentType<{
    identity: ContractIdentity | null;
    children: ReactNode;
  }>;
  readonly recordKey: (identity: ContractIdentity) => string;
  readonly encodeRecord: (raw: RememberedStored<F>) => string;
  readonly readRecord: (bytes: string) => RememberedStored<F>;
  readonly samples: RememberedValues<F>;
  readonly alternates: RememberedValues<F>;
  readonly corrupt: Readonly<Record<RememberedFieldKey<F>, unknown>>;
  readonly links: readonly {
    readonly search: string;
    readonly values: Partial<RememberedValues<F>>;
  }[];
  readonly oldLinks: readonly {
    readonly search: string;
    readonly values: Partial<RememberedValues<F>>;
  }[];
  readonly optionsMenu: RememberedOptionsMenuProbe | null;
  readonly universe?: {
    readonly field: RememberedFieldKey<F>;
    readonly stored: unknown;
    readonly members: ReadonlySet<string>;
    readonly expected: unknown;
  };
};

const ALICE: ContractIdentity = {
  orgId: "org_contract_a",
  userId: "user_alice",
};
const BOB: ContractIdentity = { orgId: "org_contract_b", userId: "user_bob" };
const OPTIONS_MENU_TIMEOUT_MS = 60_000;
const RETIRED_SORT_LINK = "sortBy=retiredCol&sortDir=desc";

export function describeRememberedViewContract<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  harness: RememberedViewContractHarness<F>,
  navigation: ContractNavigationHost
): void {
  const keys = declaration.fieldKeys;
  const menuFields = keys.filter((key) => declaration.fields[key].optionsMenu);
  const keptFields = keys.filter((key) => !declaration.fields[key].optionsMenu);
  const linkedParams = new Set(
    harness.links.flatMap((link) => [
      ...new URLSearchParams(link.search).keys(),
    ])
  );
  const linkableUnits = Object.keys(declaration.units ?? {}).filter(
    (unit) => declaration.units?.[unit]?.url
  );

  function mount(
    search: string,
    identity: ContractIdentity | null = ALICE,
    universes?: RememberedUniverses<F>
  ) {
    const host = navigation.open(search);
    const rendered = renderHook(() => harness.useSurface(universes), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(
          ContractTree,
          { Providers: harness.Providers, Wrapper: host.Wrapper, identity },
          children
        ),
    });
    return { ...rendered, host };
  }

  function seed(raw: RememberedStored<F>, identity = ALICE): string {
    const bytes = harness.encodeRecord(raw);
    localStorage.setItem(harness.recordKey(identity), bytes);
    return bytes;
  }

  function writeCounter() {
    const setItem = vi.spyOn(storageWriteTarget(), "setItem");
    setItem.mockClear();
    return (surface: ContractSurface<F>) =>
      surface.storeWrites
        ? surface.storeWrites()
        : setItem.mock.calls.filter(([key]) =>
            key.startsWith(declaration.keyPrefix)
          ).length;
  }

  function renderProbe(
    host: ReturnType<ContractNavigationHost["open"]>,
    leave?: { navigate?: (href: string) => void }
  ) {
    render(
      createElement(
        ContractTree,
        {
          Providers: harness.Providers,
          Wrapper: host.Wrapper,
          identity: ALICE,
        },
        createElement(Probe, { harness, leave })
      )
    );
  }

  function storedFields(fields: readonly string[], identity = ALICE) {
    return pick(
      harness.readRecord(
        localStorage.getItem(harness.recordKey(identity)) ?? "{}"
      ),
      fields
    );
  }

  function pick(values: object, fields: readonly string[]) {
    return Object.fromEntries(
      fields.map((field) => [field, Reflect.get(values, field)])
    );
  }

  describe(`remembered-view contract: ${declaration.id} on the ${navigation.name} adapter`, () => {
    afterEach(() => {
      vi.restoreAllMocks();
      localStorage.clear();
    });

    it("(b) a bare route restores every stored option (R2)", () => {
      seed(harness.samples);
      const { result } = mount("");
      expect(result.current.isReady).toBe(true);
      expect(pick(result.current.value, keys)).toEqual(
        pick(harness.samples, keys)
      );
    });

    it("(a) a link is shown and never stored; a later bare visit shows the stored view (R1, D-09)", () => {
      seed(harness.samples);
      const before = storedFields(keys);
      for (const link of [...harness.links, ...harness.oldLinks]) {
        const writes = writeCounter();
        const linked = mount(link.search);
        const fields = Object.keys(link.values);
        expect(pick(linked.result.current.value, fields)).toEqual(
          pick(link.values, fields)
        );
        expect(writes(linked.result.current)).toBe(0);
        expect(storedFields(keys)).toEqual(before);
        linked.unmount();
        const bare = mount("");
        expect(pick(bare.result.current.value, fields)).toEqual(
          pick(harness.samples, fields)
        );
        bare.unmount();
      }
    });

    it("(c) mount, restore, links and adoption write nothing; one gesture writes once, carrying its unit (R3, R8)", () => {
      seed(harness.samples);
      for (const link of harness.links) {
        const writes = writeCounter();
        const linked = mount(link.search);
        expect(writes(linked.result.current)).toBe(0);
        linked.unmount();
      }
      const restoreWrites = writeCounter();
      const { result } = mount("");
      expect(restoreWrites(result.current)).toBe(0);
      act(() =>
        siblingWrite(
          harness.recordKey(ALICE),
          harness.encodeRecord(harness.alternates)
        )
      );
      const writes = writeCounter();
      expect(result.current.storeWrites?.() ?? writes(result.current)).toBe(0);

      for (const field of keys) {
        const before = writes(result.current);
        act(() => result.current.set(field, harness.samples[field]));
        expect(writes(result.current) - before).toBe(1);
        const unit =
          declaration.unitFields.get(declaration.unitOf[field]) ?? [];
        expect(storedFields(unit)).toEqual(pick(result.current.value, unit));
      }
    });

    it("(d) after a sibling tab's write the stored bytes stay the sibling's, and the list follows it (R4, D-11)", () => {
      seed(harness.samples);
      const { result, rerender } = mount("");
      const sibling = harness.encodeRecord(harness.alternates);
      act(() => siblingWrite(harness.recordKey(ALICE), sibling));
      for (let index = 0; index < 3; index += 1) {
        rerender();
      }
      expect(localStorage.getItem(harness.recordKey(ALICE))).toBe(sibling);
      expect(pick(result.current.value, keys)).toEqual(
        pick(harness.alternates, keys)
      );
    });

    it("(e) a corrupt field defaults alone, the others restore, and nothing is rewritten (R5)", () => {
      for (const field of keys) {
        seed({ ...harness.samples, [field]: harness.corrupt[field] });
        const owned = keys.filter(
          (key) =>
            key !== field ||
            declaration.fields[key].slot !== RememberedRecordSlot.PageSize
        );
        const before = storedFields(owned);
        const { result, unmount } = mount("");
        expect(result.current.value[field]).toEqual(
          declaration.defaults[field]
        );
        const others = keys.filter((key) => key !== field);
        expect(pick(result.current.value, others)).toEqual(
          pick(harness.samples, others)
        );
        expect(storedFields(owned)).toEqual(before);
        unmount();
      }
    });

    it("(f) a value missing from a complete universe is not applied, and is applied while it is pending (R5)", () => {
      const open = keys.filter((key) => declaration.fields[key].fitUniverse);
      const { universe } = harness;
      if (!universe) {
        expect(open).toEqual([]);
        return;
      }
      expect(open).toContain(universe.field);
      const bytes = seed({
        ...harness.samples,
        [universe.field]: universe.stored,
      });
      const status = (value: RememberedUniverseStatus) =>
        ({
          [universe.field]: { members: universe.members, status: value },
        }) as RememberedUniverses<F>;

      const complete = mount(
        "",
        ALICE,
        status(RememberedUniverseStatus.Complete)
      );
      expect(complete.result.current.value[universe.field]).toEqual(
        universe.expected
      );
      expect(localStorage.getItem(harness.recordKey(ALICE))).toBe(bytes);
      complete.unmount();

      const pending = mount(
        "",
        ALICE,
        status(RememberedUniverseStatus.Pending)
      );
      expect(pending.result.current.value[universe.field]).toEqual(
        universe.stored
      );
    });

    it("(g) Reset view clears exactly the Options-menu options and keeps the rest (R6, D-05)", () => {
      seed(harness.samples);
      const { result } = mount("");
      const { reset } = result.current;
      if (!reset) {
        expect(menuFields).toEqual([]);
      }
      act(() => reset?.());
      expect(pick(result.current.value, menuFields)).toEqual(
        pick(declaration.defaults, menuFields)
      );
      expect(pick(result.current.value, keptFields)).toEqual(
        pick(harness.samples, keptFields)
      );
      const remount = mount("");
      expect(pick(remount.result.current.value, menuFields)).toEqual(
        pick(declaration.defaults, menuFields)
      );
    });

    it("(l) the menu Reset view sits in offers exactly the Options-menu options, and Reset clears them (D-05)", {
      timeout: OPTIONS_MENU_TIMEOUT_MS,
    }, async () => {
      const probe = harness.optionsMenu;
      if (!probe) {
        expect(menuFields).toEqual([]);
        return;
      }
      const host = navigation.open("");
      const reading = await readOptionsMenu(declaration, probe, {
        mount: () =>
          render(
            createElement(
              ContractTree,
              {
                Providers: harness.Providers,
                Wrapper: host.Wrapper,
                identity: ALICE,
              },
              createElement(probe.Page)
            )
          ).unmount,
        seedSamples: () => seed(harness.samples),
        stored: () =>
          harness.readRecord(
            localStorage.getItem(harness.recordKey(ALICE)) ?? "{}"
          ),
      });
      expect(reading).toEqual(
        expectedOptionsMenu(declaration, probe, harness.samples)
      );
    });

    it("(h) two identities stay apart, and an unresolved identity writes nothing (R7)", () => {
      const alice = mount("", ALICE);
      act(() => alice.result.current.set(keys[0], harness.samples[keys[0]]));
      alice.unmount();
      const bob = mount("", BOB);
      expect(bob.result.current.value[keys[0]]).toEqual(
        declaration.defaults[keys[0]]
      );
      expect(localStorage.getItem(harness.recordKey(BOB))).toBeNull();
      bob.unmount();

      const setItem = vi.spyOn(storageWriteTarget(), "setItem");
      setItem.mockClear();
      const pending = mount("", null);
      act(() => pending.result.current.set(keys[0], harness.samples[keys[0]]));
      expect(pending.result.current.value[keys[0]]).toEqual(
        harness.samples[keys[0]]
      );
      expect(setItem).not.toHaveBeenCalled();
    });

    it("(i) a restored view is written into a bare URL with replace on the first ready render (D-10)", () => {
      seed(harness.samples);
      const host = navigation.open("");
      renderProbe(host);
      const search = new URLSearchParams(host.search());
      for (const param of linkedParams) {
        expect(search.getAll(param).length).toBeGreaterThan(0);
      }
      expect(host.canGoBack()).toBe(false);
    });

    it("(j) a kept-alive surface whose route the reader left writes nothing into that route's URL (D-10)", () => {
      seed(harness.samples);
      const host = navigation.open("");
      const leave: { navigate?: (href: string) => void } = {};
      renderProbe(host, leave);
      act(() => leave.navigate?.(navigation.elsewhere));
      const search = new URLSearchParams(host.search());
      for (const param of declaration.ownedParams) {
        expect(search.getAll(param)).toEqual([]);
      }
    });

    it("(j) a surface that mounts while another route is current writes nothing there, and mirrors on its own route (D-10)", () => {
      seed(harness.samples);
      const host = navigation.open("", navigation.elsewhere);
      const leave: { navigate?: (href: string) => void } = {};
      renderProbe(host, leave);
      const elsewhere = new URLSearchParams(host.search());
      for (const param of declaration.ownedParams) {
        expect(elsewhere.getAll(param)).toEqual([]);
      }
      act(() => leave.navigate?.(navigation.home));
      const home = new URLSearchParams(host.search());
      for (const param of linkedParams) {
        expect(home.getAll(param).length).toBeGreaterThan(0);
      }
    });

    it("(j) a surface mounted while another route is current leaves that route's query alone (ISS-13567)", () => {
      const query = "search=kept&tab=other";
      const host = navigation.open(query, navigation.elsewhere);
      renderProbe(host);
      expect(host.search()).toBe(`?${query}`);
    });

    it("(m) a gesture on a kept-alive surface whose route the reader left writes nothing into that route's URL (ISS-13567)", () => {
      if (declaration.route === undefined) {
        return;
      }
      const host = navigation.open("");
      const { result } = renderHook(
        () => ({
          navigate: useNavigation().navigate,
          surface: harness.useSurface(),
        }),
        {
          wrapper: ({ children }: { children: ReactNode }) =>
            createElement(
              ContractTree,
              {
                Providers: harness.Providers,
                Wrapper: host.Wrapper,
                identity: ALICE,
              },
              children
            ),
        }
      );
      act(() => result.current.navigate(navigation.elsewhere));
      for (const key of keys) {
        act(() => result.current.surface.set(key, harness.alternates[key]));
      }
      const search = new URLSearchParams(host.search());
      for (const param of declaration.ownedParams) {
        expect(search.getAll(param)).toEqual([]);
      }
    });

    it("(n) a link naming a retired sort column stays as opened (FEA-720, ISS-13567)", () => {
      seed(harness.samples);
      const { host } = mount(RETIRED_SORT_LINK);
      const opened = new URLSearchParams(RETIRED_SORT_LINK);
      const search = new URLSearchParams(host.search());
      for (const param of opened.keys()) {
        expect(search.getAll(param)).toEqual(opened.getAll(param));
      }
    });

    it("(k) a reload of the URL the list wrote follows a sibling tab, before and after (R4, ISS-9568)", () => {
      seed(harness.samples);
      const first = mount("");
      act(() =>
        siblingWrite(
          harness.recordKey(ALICE),
          harness.encodeRecord(harness.alternates)
        )
      );
      const mirrored = first.host.search().slice(1);
      first.unmount();
      const reloaded = mount(mirrored);
      expect(pick(reloaded.result.current.value, keys)).toEqual(
        pick(harness.alternates, keys)
      );
      act(() =>
        siblingWrite(
          harness.recordKey(ALICE),
          harness.encodeRecord(harness.samples)
        )
      );
      expect(pick(reloaded.result.current.value, keys)).toEqual(
        pick(harness.samples, keys)
      );

      for (const unit of linkableUnits) {
        const fields = declaration.unitFields.get(unit) ?? [];
        for (const values of [declaration.defaults, harness.alternates]) {
          act(() =>
            siblingWrite(
              harness.recordKey(ALICE),
              harness.encodeRecord({
                ...harness.samples,
                ...pick(values, fields),
              })
            )
          );
        }
        const shown = mirrorParams(
          declaration,
          reloaded.result.current.value,
          new URLSearchParams()
        );
        const url = new URLSearchParams(reloaded.host.search());
        expect(unitProjection(declaration, unit, url)).toBe(shown.get(unit));
        act(() =>
          siblingWrite(
            harness.recordKey(ALICE),
            harness.encodeRecord(harness.samples)
          )
        );
      }
    });
  });
}

function Probe<F extends RememberedFields>({
  harness,
  leave,
}: {
  harness: RememberedViewContractHarness<F>;
  leave?: { navigate?: (href: string) => void };
}) {
  harness.useSurface();
  const { navigate } = useNavigation();
  if (leave) {
    leave.navigate = navigate;
  }
  return null;
}

function siblingWrite(key: string, value: string): void {
  localStorage.setItem(key, value);
  globalThis.dispatchEvent(
    new StorageEvent("storage", { key, newValue: value })
  );
}

export function storageWriteTarget(): Storage {
  const storage = globalThis.localStorage;
  return Object.hasOwn(storage, "setItem")
    ? storage
    : Object.getPrototypeOf(storage);
}
