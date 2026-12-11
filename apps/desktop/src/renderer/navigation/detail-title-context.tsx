import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { TopbarBreadcrumb } from "../components/layout/Topbar";

export type DetailKind = "session" | "branch" | "document";

export function detailTitleKey(kind: DetailKind, id: string): string {
  return `${kind}:${id}`;
}

export type PublishedDetailTitle = {
  key: string | null;
  title: string | null;
  settled?: boolean;
  ancestors?: readonly DetailTitleAncestor[];
};

type DetailTitleAncestor = Pick<TopbarBreadcrumb, "label" | "href">;

export function resolveDetailTitle(
  published: PublishedDetailTitle,
  activeKey: string | null
): string | null {
  return activeKey !== null && published.key === activeKey
    ? published.title
    : null;
}

export function resolveDetailTitleSettled(
  published: PublishedDetailTitle,
  activeKey: string | null
): boolean {
  return (
    activeKey !== null &&
    published.key === activeKey &&
    published.settled === true
  );
}

const EMPTY_DETAIL_TITLE: PublishedDetailTitle = {
  key: null,
  settled: false,
  title: null,
};

type DetailTitleContextValue = {
  detail: PublishedDetailTitle;
  setDetail: (detail: PublishedDetailTitle) => void;
};

const DetailTitleContext = createContext<DetailTitleContextValue | null>(null);

export function DetailTitleProvider({ children }: { children: ReactNode }) {
  const [detail, setDetail] =
    useState<PublishedDetailTitle>(EMPTY_DETAIL_TITLE);
  const value = useMemo(() => ({ detail, setDetail }), [detail]);
  return (
    <DetailTitleContext.Provider value={value}>
      {children}
    </DetailTitleContext.Provider>
  );
}

export function useDetailTitle(): PublishedDetailTitle {
  return useContext(DetailTitleContext)?.detail ?? EMPTY_DETAIL_TITLE;
}

export function usePublishDetailTitle(
  key: string,
  title: string | null,
  settled = false,
  ancestors: readonly DetailTitleAncestor[] = EMPTY_ANCESTORS
): void {
  const ctx = useContext(DetailTitleContext);
  const setDetail = ctx?.setDetail;
  const ancestorsKey = JSON.stringify(ancestors);
  const stableAncestors = useMemo<readonly DetailTitleAncestor[]>(
    () => JSON.parse(ancestorsKey),
    [ancestorsKey]
  );
  useEffect(() => {
    if (!setDetail) {
      return;
    }
    setDetail({ ancestors: stableAncestors, key, settled, title });
    return () => setDetail(EMPTY_DETAIL_TITLE);
  }, [setDetail, key, title, settled, stableAncestors]);
}

export function resolveDetailAncestors(
  published: PublishedDetailTitle,
  activeKey: string | null
): readonly DetailTitleAncestor[] {
  return activeKey !== null && published.key === activeKey
    ? (published.ancestors ?? EMPTY_ANCESTORS)
    : EMPTY_ANCESTORS;
}

const EMPTY_ANCESTORS: readonly DetailTitleAncestor[] = [];
