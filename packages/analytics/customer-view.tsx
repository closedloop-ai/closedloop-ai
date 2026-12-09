"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";

export type CustomerViewState = {
  active: boolean;
  exemptFlagKeys: ReadonlySet<string>;
};

export function useCustomerViewState(): CustomerViewState {
  return useContext(CustomerViewContext);
}

export function suppressesFeatureFlag(
  state: CustomerViewState,
  flagKey: string
): boolean {
  return state.active && !state.exemptFlagKeys.has(flagKey);
}

export function CustomerViewProvider({
  active,
  exemptFlagKeys,
  children,
}: {
  active: boolean;
  exemptFlagKeys?: readonly string[];
  children: ReactNode;
}) {
  const value = useMemo<CustomerViewState>(
    () => ({ active, exemptFlagKeys: new Set(exemptFlagKeys ?? []) }),
    [active, exemptFlagKeys]
  );

  return (
    <CustomerViewContext.Provider value={value}>
      {children}
    </CustomerViewContext.Provider>
  );
}

const INACTIVE_CUSTOMER_VIEW: CustomerViewState = {
  active: false,
  exemptFlagKeys: new Set(),
};

const CustomerViewContext = createContext<CustomerViewState>(
  INACTIVE_CUSTOMER_VIEW
);
