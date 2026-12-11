import { useEffect, useState } from "react";
import { macStoplightUnderlayEnabled } from "../../platform";

const REDRAW_BRIDGE_MS = 250;

export function MacWindowControlsUnderlay() {
  const [visible, setVisible] = useState(
    () => macStoplightUnderlayEnabled() && !document.hasFocus()
  );

  useEffect(() => {
    if (!macStoplightUnderlayEnabled()) {
      return;
    }
    let bridge: ReturnType<typeof setTimeout> | undefined;
    const showNow = () => {
      clearTimeout(bridge);
      setVisible(true);
    };
    const hideAfterRedraw = () => {
      clearTimeout(bridge);
      bridge = setTimeout(() => setVisible(false), REDRAW_BRIDGE_MS);
    };
    window.addEventListener("blur", showNow);
    window.addEventListener("focus", hideAfterRedraw);
    return () => {
      clearTimeout(bridge);
      window.removeEventListener("blur", showNow);
      window.removeEventListener("focus", hideAfterRedraw);
    };
  }, []);

  if (!visible) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-[19px] left-[20px] z-50 flex items-center gap-2"
    >
      <span className="size-3 rounded-full bg-[#c4c4c4]/50" />
      <span className="size-3 rounded-full bg-[#c4c4c4]/50" />
      <span className="size-3 rounded-full bg-[#c4c4c4]/50" />
    </div>
  );
}
