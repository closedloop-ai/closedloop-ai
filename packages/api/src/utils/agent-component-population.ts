import type { AgentComponentListResponse } from "../types/agent-component.ts";

export async function collectComponentPopulation(
  readPage: (page: {
    limit: number;
    offset: number;
  }) => Promise<AgentComponentListResponse>,
  bounds: { pageSize: number; offset?: number; maxPageSize?: number }
): Promise<AgentComponentListResponse> {
  const pageSize = Math.max(1, Math.floor(bounds.pageSize));
  const baseOffset = Math.max(0, Math.floor(bounds.offset ?? 0));
  const maxPageSize = Math.max(pageSize, bounds.maxPageSize ?? pageSize);
  const items: AgentComponentListResponse["items"] = [];
  const seen = new Set<string>();
  let limit = pageSize;
  let offset = baseOffset;
  let total = 0;
  let widened = false;

  for (;;) {
    const page = await readPage({ limit, offset });
    total = page.total;
    for (const item of page.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
    if (
      page.items.length === 0 ||
      page.hasMore === false ||
      items.length >= total
    ) {
      break;
    }
    if (!widened) {
      widened = true;
      const width = remainderWidth(total, baseOffset, pageSize, maxPageSize);
      if (width > limit) {
        limit = width;
        offset = baseOffset;
        items.length = 0;
        seen.clear();
        continue;
      }
    }
    offset += page.items.length;
  }

  return { items, total, hasMore: items.length < total };
}

function remainderWidth(
  total: number,
  baseOffset: number,
  pageSize: number,
  maxPageSize: number
): number {
  if (!Number.isFinite(total)) {
    return pageSize;
  }
  return Math.min(
    maxPageSize,
    Math.max(pageSize, Math.floor(total) - baseOffset)
  );
}
