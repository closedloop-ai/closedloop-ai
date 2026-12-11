import { DESKTOP_DEEP_LINK_URL } from "@repo/api/src/types/desktop-deep-link";

export function openDesktopApp(): void {
  globalThis.location.assign(DESKTOP_DEEP_LINK_URL);
}
