export type OrderedSection = {
  key: string;
  ids: string[];
};

export type SectionSize = {
  key: string;
  size: number;
};

export type SectionSlice = {
  key: string;
  skip: number;
  take: number;
};

export type SectionPlanSlicePage = {
  slices: SectionSlice[];
  continuedSectionKeys: Set<string>;
};

export type SectionPlanPage = {
  ids: string[];
  continuedSectionKeys: Set<string>;
};

export type SectionPagePlan = {
  pages: SectionPlanPage[];
  sectionTotals: Map<string, number>;
};

export type SectionSlicePlan = {
  pages: SectionPlanSlicePage[];
  sectionTotals: Map<string, number>;
};

export function planSectionPages(
  sections: readonly SectionSize[],
  pageSize: number
): SectionSlicePlan {
  const size = Math.max(1, Math.floor(pageSize));
  const pages: SectionPlanSlicePage[] = [];
  const sectionTotals = new Map<string, number>();
  let open = emptySlicePage();
  let openCount = 0;

  for (const section of sections) {
    assertPlannableSection(section, sectionTotals);
    sectionTotals.set(section.key, section.size);
    if (openCount > 0 && openCount + section.size > size) {
      pages.push(open);
      open = emptySlicePage();
      openCount = 0;
    }
    let taken = 0;
    while (taken < section.size) {
      if (openCount >= size) {
        pages.push(open);
        open = emptySlicePage();
        openCount = 0;
        open.continuedSectionKeys.add(section.key);
      }
      const take = Math.min(size - openCount, section.size - taken);
      open.slices.push({ key: section.key, skip: taken, take });
      openCount += take;
      taken += take;
    }
  }
  if (openCount > 0) {
    pages.push(open);
  }
  return { pages, sectionTotals };
}

export function packSectionsIntoPages(
  sections: readonly OrderedSection[],
  pageSize: number
): SectionPagePlan {
  const idsByKey = new Map(
    sections.map((section) => [section.key, section.ids])
  );
  const plan = planSectionPages(
    sections.map((section) => ({ key: section.key, size: section.ids.length })),
    pageSize
  );
  return {
    pages: plan.pages.map((page) => ({
      continuedSectionKeys: page.continuedSectionKeys,
      ids: page.slices.flatMap((slice) =>
        (idsByKey.get(slice.key) ?? []).slice(
          slice.skip,
          slice.skip + slice.take
        )
      ),
    })),
    sectionTotals: plan.sectionTotals,
  };
}

function emptySlicePage(): SectionPlanSlicePage {
  return { slices: [], continuedSectionKeys: new Set<string>() };
}

function assertPlannableSection(
  section: SectionSize,
  planned: ReadonlyMap<string, number>
): void {
  if (planned.has(section.key)) {
    throw new Error(`planSectionPages: duplicate section key "${section.key}"`);
  }
  if (!Number.isSafeInteger(section.size) || section.size < 0) {
    throw new Error(
      `planSectionPages: section "${section.key}" size must be a non-negative safe integer, got ${String(section.size)}`
    );
  }
}
