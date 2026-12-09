import { useDocumentTitle } from "@repo/app/shared/hooks/use-document-title";
import { NavId } from "./route-table";

export function useDesktopDocumentTitle(input: {
  enabled: boolean;
  routeNavId: NavId | null;
  detailSessionId: string | null;
  detailBranchId: string | null;
  detailTitle: string | null;
}): void {
  useDocumentTitle(input.enabled ? resolveDesktopDocumentTitle(input) : null);
}

export function resolveDesktopDocumentTitle(input: {
  routeNavId: NavId | null;
  detailSessionId: string | null;
  detailBranchId: string | null;
  detailTitle: string | null;
}): string | null {
  if (input.detailSessionId) {
    return input.detailTitle ?? "Session";
  }
  if (input.detailBranchId) {
    return input.detailTitle ?? "Branch";
  }
  if (input.routeNavId === NavId.Sessions) {
    return "Sessions";
  }
  if (input.routeNavId === NavId.Branches) {
    return "Branches";
  }
  return null;
}
