"use client";

import { SidebarInset } from "@repo/design-system/components/ui/sidebar";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";

export function ShellInset({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  return (
    <SetShellInsetHiddenContext value={setHidden}>
      <SidebarInset aria-hidden={hidden ? true : undefined}>
        {children}
      </SidebarInset>
    </SetShellInsetHiddenContext>
  );
}

export function useHideShellInset(hidden: boolean): void {
  const setHidden = useContext(SetShellInsetHiddenContext);
  useEffect(() => {
    if (!(hidden && setHidden)) {
      return;
    }
    setHidden(true);
    return () => setHidden(false);
  }, [hidden, setHidden]);
}

const SetShellInsetHiddenContext = createContext<
  ((hidden: boolean) => void) | null
>(null);
