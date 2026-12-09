"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useState,
} from "react";

const AnalysisBannerOffsetContext = createContext<
  ((height: number) => void) | null
>(null);

export function AnalysisBannerOffsetProvider({
  children,
}: {
  children: (offsetPx: number) => ReactNode;
}) {
  const [offsetPx, setOffsetPx] = useState(0);
  const report = useCallback((height: number) => {
    setOffsetPx((previous) => (previous === height ? previous : height));
  }, []);
  return (
    <AnalysisBannerOffsetContext.Provider value={report}>
      {children(offsetPx)}
    </AnalysisBannerOffsetContext.Provider>
  );
}

export function useAnalysisBannerHeightReporter():
  | ((height: number) => void)
  | undefined {
  return useContext(AnalysisBannerOffsetContext) ?? undefined;
}
