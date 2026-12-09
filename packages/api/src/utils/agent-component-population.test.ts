import { describe, expect, it, vi } from "vitest";
import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
  Harness,
  SourceType,
} from "../types/agent-component.js";
import { collectComponentPopulation } from "./agent-component-population.js";

const POPULATION_SIZE = 47;
const PAGE_SIZE = 10;
const LAST_ID = `c-${POPULATION_SIZE - 1}`;

describe("collectComponentPopulation", () => {
  it("follows every page of an honestly paginated producer", async () => {
    const readPage = pagingProducer(POPULATION_SIZE);

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
      maxPageSize: Number.POSITIVE_INFINITY,
    });

    expect(result.items).toHaveLength(POPULATION_SIZE);
    expect(result.total).toBe(POPULATION_SIZE);
    expect(result.hasMore).toBe(false);
    expect(result.items.at(-1)?.id).toBe(LAST_ID);
    expect(readPage).toHaveBeenCalledTimes(2);
    expect(readPage).toHaveBeenNthCalledWith(1, {
      limit: PAGE_SIZE,
      offset: 0,
    });
    expect(readPage).toHaveBeenNthCalledWith(2, {
      limit: POPULATION_SIZE,
      offset: 0,
    });
  });

  it("never asks a wire producer for a page wider than it accepts", async () => {
    const readPage = pagingProducer(POPULATION_SIZE);

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
      maxPageSize: PAGE_SIZE,
    });

    expect(result.items).toHaveLength(POPULATION_SIZE);
    expect(result.hasMore).toBe(false);
    for (const [page] of readPage.mock.calls) {
      expect(page.limit).toBeLessThanOrEqual(PAGE_SIZE);
    }
    expect(readPage).toHaveBeenCalledTimes(5);
  });

  it("advances by the rows a clamping producer RETURNED, not the width asked for", async () => {
    const readPage = pagingProducer(POPULATION_SIZE, { clampTo: 4 });

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
    });

    expect(result.items).toHaveLength(POPULATION_SIZE);
    expect(result.hasMore).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(
      Array.from({ length: POPULATION_SIZE }, (_u, index) => `c-${index}`)
    );
  });

  it("admits a row seen in two snapshots once, and reports the set it displaced as partial", async () => {
    const snapshots: AgentComponentListResponse[] = [
      { items: [component("a"), component("b")], total: 4, hasMore: true },
      { items: [component("a"), component("b")], total: 4, hasMore: true },
      { items: [component("b"), component("c")], total: 4, hasMore: false },
    ];
    const exhausted: AgentComponentListResponse = {
      items: [],
      total: 4,
      hasMore: false,
    };
    const readPage = vi.fn(
      (): Promise<AgentComponentListResponse> =>
        Promise.resolve(snapshots.shift() ?? exhausted)
    );

    const result = await collectComponentPopulation(readPage, { pageSize: 2 });

    expect(result.items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(result.total).toBe(4);
    expect(result.hasMore).toBe(true);
  });

  it("pages a producer that omits `hasMore`, using `total` alone", async () => {
    const readPage = pagingProducer(POPULATION_SIZE, { omitHasMore: true });

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
    });

    expect(result.items).toHaveLength(POPULATION_SIZE);
    expect(result.hasMore).toBe(false);
  });

  it("stops — and says so — when a producer contradicts its own total", async () => {
    const readPage = vi.fn(() =>
      Promise.resolve({
        items: [component("only")],
        total: 9,
        hasMore: false,
      })
    );

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
    });

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(true);
  });

  it("stops on an empty page even when the producer still claims more", async () => {
    const readPage = vi.fn(() =>
      Promise.resolve({ items: [], total: 500, hasMore: true })
    );

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
    });

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(result.items).toHaveLength(0);
    expect(result.hasMore).toBe(true);
  });

  it("clamps a nonsensical page size and offset at BOTH ends", async () => {
    const readPage = pagingProducer(3);

    await collectComponentPopulation(readPage, { pageSize: 0, offset: -5 });

    expect(readPage).toHaveBeenCalledWith({ limit: 1, offset: 0 });
  });

  it("starts from the requested offset", async () => {
    const readPage = pagingProducer(POPULATION_SIZE);

    const result = await collectComponentPopulation(readPage, {
      pageSize: PAGE_SIZE,
      offset: 40,
    });

    expect(result.items).toHaveLength(7);
    expect(result.total).toBe(POPULATION_SIZE);
    expect(result.hasMore).toBe(true);
  });
});

function component(id: string): AgentComponent {
  return {
    id,
    slug: `skill::${id}`,
    name: id,
    kind: AgentComponentKind.Skill,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 0,
    sessions: 0,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    locPerDollar: null,
    firstSeenAt: "",
    lastSeenAt: "",
  };
}

function pagingProducer(
  size: number,
  options: { omitHasMore?: boolean; clampTo?: number } = {}
) {
  const population = Array.from({ length: size }, (_unused, index) =>
    component(`c-${index}`)
  );
  return vi.fn(
    (page: {
      limit: number;
      offset: number;
    }): Promise<AgentComponentListResponse> => {
      const width = Math.min(page.limit, options.clampTo ?? page.limit);
      const items = population.slice(page.offset, page.offset + width);
      return Promise.resolve({
        items,
        total: population.length,
        ...(options.omitHasMore
          ? {}
          : { hasMore: page.offset + items.length < population.length }),
      });
    }
  );
}
