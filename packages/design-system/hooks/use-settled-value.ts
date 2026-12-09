"use client";

import { useIsomorphicLayoutEffect } from "@closedloop-ai/design-system/hooks/use-isomorphic-layout-effect";
import { useRef, useState } from "react";

const useSettleEffect = useIsomorphicLayoutEffect;

export function useSettledValue<T>(value: T, settleMs: number): T {
  const [settled, setSettled] = useState<T>(value);
  const hasAppliedChangeRef = useRef(false);
  const [wasDamping, setWasDamping] = useState(settleMs > 0);
  const isDamping = settleMs > 0;

  if (isDamping !== wasDamping) {
    setWasDamping(isDamping);
    setSettled(value);
    hasAppliedChangeRef.current = isDamping;
  }

  useSettleEffect(() => {
    if (settleMs <= 0 || Object.is(settled, value)) {
      return;
    }
    if (!hasAppliedChangeRef.current) {
      hasAppliedChangeRef.current = true;
      setSettled(value);
      return;
    }
    const timer = setTimeout(() => setSettled(value), settleMs);
    return () => clearTimeout(timer);
  }, [value, settleMs, settled]);

  return settleMs > 0 ? settled : value;
}
