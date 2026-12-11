import { useCallback, useMemo, useRef } from "react";
import type { RememberedViewDeclaration } from "../remembered-view-declaration";
import type { RememberedFields } from "../remembered-view-field";
import type { RememberedStored } from "../remembered-view-policy";
import { ownRecordKey } from "../remembered-view-record-key";
import type { RememberedViewStore } from "../remembered-view-stores";
import { contractProviders, userScopedKey } from "./contract-providers";
import type { RememberedViewContractHarness } from "./remembered-view-contract";

type HarnessStorage = "Providers" | "encodeRecord" | "readRecord" | "recordKey";
type HarnessDefaults = "links" | "oldLinks" | "optionsMenu";

export type ContractHarnessConfig<F extends RememberedFields> = Omit<
  RememberedViewContractHarness<F>,
  HarnessStorage | HarnessDefaults
> &
  Partial<Pick<RememberedViewContractHarness<F>, HarnessDefaults>> & {
    readonly flags?: readonly string[];
    readonly tableRecord?: {
      readonly keySuffix?: string;
      readonly encode: (remembered: RememberedStored<F>) => object;
    };
  };

export function contractHarness<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  persistKey: string,
  config: ContractHarnessConfig<F>
): RememberedViewContractHarness<F> {
  const { flags, tableRecord, ...surface } = config;
  const base = `${declaration.keyPrefix}${persistKey}${tableRecord?.keySuffix ?? ""}`;
  const remembered = (raw: object): RememberedStored<F> => {
    const picked: RememberedStored<F> = {};
    for (const key of declaration.fieldKeys) {
      if (Object.hasOwn(raw, key)) {
        picked[key] = Reflect.get(raw, key);
      }
    }
    return picked;
  };
  return {
    links: [],
    oldLinks: [],
    optionsMenu: null,
    ...surface,
    Providers: contractProviders(flags),
    encodeRecord: (raw) =>
      JSON.stringify(tableRecord ? tableRecord.encode(remembered(raw)) : raw),
    readRecord: (bytes) =>
      tableRecord ? remembered(JSON.parse(bytes)) : JSON.parse(bytes),
    recordKey: (identity) =>
      tableRecord
        ? userScopedKey(base, identity)
        : ownRecordKey(userScopedKey(base, identity)),
  };
}

export function useStoreWriteSpy<F extends RememberedFields>(
  store: RememberedViewStore<F>
): { store: RememberedViewStore<F>; storeWrites: () => number } {
  const count = useRef(0);
  const spied = useMemo(
    () => ({
      ...store,
      write: (patch: RememberedStored<F>) => {
        count.current += 1;
        store.write(patch);
      },
    }),
    [store]
  );
  const storeWrites = useCallback(() => count.current, []);
  return { store: spied, storeWrites };
}
