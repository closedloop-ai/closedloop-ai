export const INVENTORY_SELECT = inventorySelect("content");
export const LIST_INVENTORY_SELECT = inventorySelect("NULL AS content");

export type ComponentInventoryRow = {
  id: string;
  component_kind: string;
  external_id: string;
  component_key: string | null;
  name: string | null;
  harness: string | null;
  source: string | null;
  description: string | null;
  source_url: string | null;
  install_path: string | null;
  pack_id: string | null;
  scope: string | null;
  project_path: string | null;
  metadata: string | null;
  content: string | null;
  content_hash: string | null;
  resolved_state: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
};

function inventorySelect(contentColumn: "content" | "NULL AS content"): string {
  return `SELECT
    id, component_kind, external_id, component_key, name, harness, source,
    description, source_url, install_path, pack_id, scope, project_path,
    metadata, ${contentColumn}, content_hash, resolved_state, first_seen_at, last_seen_at
  FROM agent_components
  WHERE uninstalled_at IS NULL`;
}
