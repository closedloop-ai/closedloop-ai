import { useEffect, useRef } from "react";

export function useCancelledRef(): { readonly current: boolean } {
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  return cancelledRef;
}
