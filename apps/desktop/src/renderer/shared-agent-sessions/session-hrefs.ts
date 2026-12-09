import type { SessionHrefTarget } from "@repo/app/agents/lib/agent-component-session-adapter";
import { sessionDetailHref } from "../navigation/route-table";

export function desktopSessionDetailHref(item: SessionHrefTarget): string {
  return sessionDetailHref(item.id);
}
