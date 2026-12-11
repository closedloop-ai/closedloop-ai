import { ViewOnlineAction } from "@repo/app/help/components/help-view-online-action";
import type { ReactNode } from "react";
import { DEFAULT_DOCS_SITE_URL } from "../../../shared/docs-help-contract";
import { NavId } from "../../navigation/route-table";

export function helpUnavailableAction(pageId: NavId): ReactNode {
  if (pageId !== NavId.Help) {
    return null;
  }
  return <ViewOnlineAction docsSiteUrl={DEFAULT_DOCS_SITE_URL} />;
}
