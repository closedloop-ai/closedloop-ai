"use client";

import { useCallback } from "react";
import type { RememberedViewDeclaration } from "../remembered-view/remembered-view-declaration";
import type { RememberedField } from "../remembered-view/remembered-view-field";
import { useOwnRecordStore } from "../remembered-view/remembered-view-stores";
import { useRememberedView } from "../remembered-view/use-remembered-view";
import { useRememberedViewListWriter } from "../remembered-view/use-remembered-view-list-writer";

export type RememberedTabFields<T extends string> = {
  readonly tab: RememberedField<T>;
};

export function useRememberedTab<T extends string>(
  declaration: RememberedViewDeclaration<RememberedTabFields<T>>,
  persistKey: string
): {
  activeTab: T;
  setActiveTab: (tab: string) => void;
  isReady: boolean;
} {
  const store = useOwnRecordStore(declaration, persistKey);
  const view = useRememberedView(declaration, { store });
  const writeList = useRememberedViewListWriter(view);
  const { setTab } = view;

  const { parse } = declaration.fields.tab;
  const setActiveTab = useCallback(
    (tab: string) => {
      const next = parse(tab);
      if (next === undefined) {
        return;
      }
      setTab(next);
      writeList();
    },
    [parse, setTab, writeList]
  );

  return {
    activeTab: view.value.tab,
    isReady: view.isReady,
    setActiveTab,
  };
}
