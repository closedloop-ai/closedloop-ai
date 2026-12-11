import { NavId } from "./route-table";

export type DocsAnchor = {
  page: string;
  heading?: string;
};

export const NAV_DOCS_ANCHORS: Partial<Record<NavId, DocsAnchor>> = {
  settings: { page: "mechanisms/desktop-gateway" },
  diagnostics: { page: "resources/troubleshooting" },
  [NavId.Sessions]: { page: "mechanisms/sessions" },
};

export function staticDocsAnchorFor(navId: NavId): DocsAnchor | null {
  return NAV_DOCS_ANCHORS[navId] ?? null;
}
