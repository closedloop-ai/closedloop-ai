import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { type DocsAnchor, staticDocsAnchorFor } from "./docs-anchor";
import type { NavId } from "./route-table";

type DocsAnchorContextValue = {
  anchorsByNav: Readonly<Partial<Record<NavId, DocsAnchor>>>;
  publish: (navId: NavId, anchor: DocsAnchor | null) => void;
};

const DocsAnchorContext = createContext<DocsAnchorContextValue | null>(null);

export function DocsAnchorProvider({ children }: { children: ReactNode }) {
  const [anchorsByNav, setAnchorsByNav] = useState<
    Partial<Record<NavId, DocsAnchor>>
  >({});
  const publish = useCallback<DocsAnchorContextValue["publish"]>(
    (navId, anchor) => {
      setAnchorsByNav((prev) => {
        if (anchor === null) {
          if (prev[navId] === undefined) {
            return prev;
          }
          const next = { ...prev };
          delete next[navId];
          return next;
        }
        const current = prev[navId];
        if (
          current &&
          current.page === anchor.page &&
          current.heading === anchor.heading
        ) {
          return prev;
        }
        return { ...prev, [navId]: anchor };
      });
    },
    []
  );
  const value = useMemo<DocsAnchorContextValue>(
    () => ({ anchorsByNav, publish }),
    [anchorsByNav, publish]
  );
  return (
    <DocsAnchorContext.Provider value={value}>
      {children}
    </DocsAnchorContext.Provider>
  );
}

export function useDocsAnchor(navId: NavId, anchor: DocsAnchor | null): void {
  const ctx = useContext(DocsAnchorContext);
  const publish = ctx?.publish;
  const page = anchor?.page ?? null;
  const heading = anchor?.heading ?? null;
  useEffect(() => {
    if (!publish) {
      return;
    }
    publish(
      navId,
      page === null ? null : { page, heading: heading ?? undefined }
    );
    return () => publish(navId, null);
  }, [publish, navId, page, heading]);
}

export function useResolvedDocsAnchor(navId: NavId | null): DocsAnchor | null {
  const ctx = useContext(DocsAnchorContext);
  const published = navId === null ? undefined : ctx?.anchorsByNav[navId];
  if (published) {
    return published;
  }
  return navId === null ? null : staticDocsAnchorFor(navId);
}
