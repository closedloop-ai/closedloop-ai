import type {
  DocsHelpNavGroup,
  DocsHelpNavPage,
} from "../../shared/docs-help-contract.js";

export const UNGROUPED_NAV_LABEL = "More";

export function buildDocsNavTree(
  pages: readonly DocsHelpNavPage[]
): DocsHelpNavGroup[] {
  const groupsInOrder: string[] = [];
  const pagesByGroup = new Map<string, DocsHelpNavPage[]>();

  for (const page of pages) {
    const group =
      page.group && page.group.length > 0 ? page.group : UNGROUPED_NAV_LABEL;
    let bucket = pagesByGroup.get(group);
    if (!bucket) {
      bucket = [];
      pagesByGroup.set(group, bucket);
      groupsInOrder.push(group);
    }
    bucket.push(page);
  }

  const orderedGroups = groupsInOrder.filter(
    (group) => group !== UNGROUPED_NAV_LABEL
  );
  if (pagesByGroup.has(UNGROUPED_NAV_LABEL)) {
    orderedGroups.push(UNGROUPED_NAV_LABEL);
  }

  return orderedGroups.map((group) => {
    const bucket = pagesByGroup.get(group);
    return { group, pages: bucket ?? [] };
  });
}
