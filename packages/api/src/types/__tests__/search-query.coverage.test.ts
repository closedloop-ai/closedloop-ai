import { describe, expect, it } from "vitest";
import { Priority } from "../common";
import { IssueStatus } from "../document";
import { SearchEntityType } from "../search-entity-kind";
import {
  hasStructuredFilters,
  OFFERED_STATUS_VALUES,
  PRIORITY_OPERATORS,
  PRIORITY_VALUES,
  PROJECT_OPERATORS,
  PriorityFilterKind,
  parseSearchQuery,
  SEARCH_FILTER_KEYS,
  SearchFilterKey,
  SearchFilterOperator,
  SearchSuggestionSource,
  STATUS_OPERATORS,
  TYPE_OPERATORS,
  UPDATED_OPERATORS,
} from "../search-query";

const NOW = new Date("2026-07-10T00:00:00.000Z");

describe("parseSearchQuery tokenizing", () => {
  it("collapses repeated, leading and trailing whitespace", () => {
    const parsed = parseSearchQuery("  foo   bar  ", NOW);
    expect(parsed.text).toBe("foo bar");
    expect(parsed.errors).toEqual([]);
  });

  it("treats an unknown key with an operator as free text", () => {
    const parsed = parseSearchQuery("foo>=bar", NOW);
    expect(parsed.text).toBe("foo>=bar");
    expect(hasStructuredFilters(parsed.filters)).toBe(false);
  });
});

describe("parseSearchQuery :updated dates", () => {
  it("rejects a date-shaped but invalid calendar date", () => {
    const parsed = parseSearchQuery("updated:2026-13-01", NOW);
    expect(parsed.filters.updated).toBeUndefined();
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]?.token).toBe("updated:2026-13-01");
  });

  it("accepts a full ISO timestamp", () => {
    const parsed = parseSearchQuery("updated>2026-07-01T12:00:00Z", NOW);
    expect(parsed.errors).toEqual([]);
    expect(parsed.filters.updated).toEqual({
      kind: "bound",
      operator: SearchFilterOperator.Gt,
      date: new Date("2026-07-01T12:00:00Z"),
    });
  });

  it("rejects an unparseable non-ISO value", () => {
    const parsed = parseSearchQuery("updated:banana", NOW);
    expect(parsed.filters.updated).toBeUndefined();
    expect(parsed.errors).toHaveLength(1);
  });
});

describe("parseSearchQuery :project", () => {
  it("rejects a quoted whitespace-only project as a missing value", () => {
    const parsed = parseSearchQuery('project:"   "', NOW);
    expect(parsed.filters.project).toBeUndefined();
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]?.token).toBe("project:   ");
  });
});

describe("hasStructuredFilters", () => {
  it("is false for no filters", () => {
    expect(hasStructuredFilters({})).toBe(false);
  });

  it.each(["status:DONE", "priority>=HIGH", "project:Alpha", "updated>7d"])(
    "is true when only %s is set",
    (query) => {
      const parsed = parseSearchQuery(query, NOW);
      expect(parsed.errors).toEqual([]);
      expect(hasStructuredFilters(parsed.filters)).toBe(true);
    }
  );
});

const DAY_MS = 86_400_000;
const UUID = "00000000-0000-4000-8000-000000000001";

describe("parseSearchQuery key splitting", () => {
  it("does not read a key out of a token with no operator", () => {
    const parsed = parseSearchQuery("typeX", NOW);
    expect(parsed).toEqual({ text: "typeX", filters: {}, errors: [] });
  });

  it("does not lift a UUID with a prefix or suffix", () => {
    expect(parseSearchQuery(`a${UUID}`, NOW)).toEqual({
      text: `a${UUID}`,
      filters: {},
      errors: [],
    });
    expect(parseSearchQuery(`${UUID}a`, NOW)).toEqual({
      text: `${UUID}a`,
      filters: {},
      errors: [],
    });
  });

  it("lifts an exact UUID", () => {
    expect(parseSearchQuery(UUID, NOW)).toEqual({
      text: "",
      filters: {},
      errors: [],
      idLookup: { uuid: UUID },
    });
  });

  it("reports a whitespace-only quoted value as missing", () => {
    expect(parseSearchQuery('status:"  "', NOW).errors).toEqual([
      { token: "status:  ", message: "status requires a value" },
    ]);
  });
});

describe("parseSearchQuery value trimming", () => {
  it("trims a quoted type value", () => {
    expect(parseSearchQuery('type:" document "', NOW)).toEqual({
      text: "",
      filters: { type: { kinds: [SearchEntityType.Document] } },
      errors: [],
    });
  });

  it("trims a quoted status value", () => {
    expect(parseSearchQuery('status:" done "', NOW).filters).toEqual({
      status: { operator: SearchFilterOperator.Eq, value: IssueStatus.Done },
    });
  });

  it("trims a quoted priority value", () => {
    expect(parseSearchQuery('priority:" high "', NOW).filters).toEqual({
      priority: {
        kind: PriorityFilterKind.Ordinal,
        operator: SearchFilterOperator.Eq,
        value: Priority.High,
      },
    });
  });

  it("trims a quoted project value", () => {
    expect(parseSearchQuery('project:" Alpha "', NOW).filters).toEqual({
      project: { value: "Alpha" },
    });
  });

  it("trims each side of a quoted :updated range", () => {
    expect(parseSearchQuery('updated:"7d .. 1d"', NOW)).toEqual({
      text: "",
      filters: {
        updated: {
          kind: "range",
          from: new Date(NOW.getTime() - 7 * DAY_MS),
          to: new Date(NOW.getTime() - DAY_MS),
        },
      },
      errors: [],
    });
  });
});

describe("parseSearchQuery operator errors", () => {
  it("rejects :status with >", () => {
    expect(parseSearchQuery("status>DONE", NOW)).toEqual({
      text: "",
      filters: {},
      errors: [
        { token: "status>DONE", message: ":status supports = and != only" },
      ],
    });
  });

  it("rejects :project with !=", () => {
    expect(parseSearchQuery("project!=Alpha", NOW)).toEqual({
      text: "",
      filters: {},
      errors: [
        { token: "project!=Alpha", message: ":project supports = only" },
      ],
    });
  });

  it.each(["status:NOPE", "priority:NOPE", "updated:banana"])(
    "an invalid %s leaves no filter key behind",
    (query) => {
      const parsed = parseSearchQuery(query, NOW);
      expect(Object.keys(parsed.filters)).toEqual([]);
      expect(parsed.errors).toHaveLength(1);
    }
  );

  it("an invalid project leaves no filter key behind", () => {
    const parsed = parseSearchQuery("project>x", NOW);
    expect(Object.keys(parsed.filters)).toEqual([]);
  });
});

describe("parseSearchQuery :updated date grammar", () => {
  it("rejects a range whose start is invalid", () => {
    expect(parseSearchQuery("updated:banana..7d", NOW)).toEqual({
      text: "",
      filters: {},
      errors: [
        {
          token: "updated:banana..7d",
          message: "Invalid :updated range: banana..7d",
        },
      ],
    });
  });

  it("accepts multi-digit relative days", () => {
    expect(parseSearchQuery("updated>30d", NOW).filters.updated).toEqual({
      kind: "bound",
      operator: SearchFilterOperator.Gt,
      date: new Date(NOW.getTime() - 30 * DAY_MS),
    });
  });

  it.each(["7dx", "x7d"])("rejects relative-shaped %s", (value) => {
    const parsed = parseSearchQuery(`updated>${value}`, NOW);
    expect(parsed.filters).toEqual({});
    expect(parsed.errors).toEqual([
      { token: `updated>${value}`, message: `Invalid :updated date: ${value}` },
    ]);
  });

  it.each(["12026-07-01", "2026-7-01", "2026-07-1"])(
    "non-strict date %s falls back to Date parsing",
    (value) => {
      const parsed = parseSearchQuery(`updated>${value}`, NOW);
      expect(parsed.errors).toEqual([]);
      expect(parsed.filters.updated).toEqual({
        kind: "bound",
        operator: SearchFilterOperator.Gt,
        date: new Date(value),
      });
    }
  );
});

describe("hasStructuredFilters owner", () => {
  it("is true for an owner-only query", () => {
    const parsed = parseSearchQuery("@alice", NOW);
    expect(parsed.filters).toEqual({ owner: ["alice"] });
    expect(hasStructuredFilters(parsed.filters)).toBe(true);
  });
});

describe("typeahead metadata", () => {
  it("orders priorities low to high", () => {
    expect(PRIORITY_VALUES).toEqual([
      Priority.Low,
      Priority.Medium,
      Priority.High,
      Priority.Urgent,
    ]);
  });

  it("pins each key's operators", () => {
    const { Eq, Neq, Gt, Lt, Gte, Lte } = SearchFilterOperator;
    expect(TYPE_OPERATORS).toEqual([Eq]);
    expect(STATUS_OPERATORS).toEqual([Eq, Neq]);
    expect(PRIORITY_OPERATORS).toEqual([Eq, Neq, Gt, Lt, Gte, Lte]);
    expect(PROJECT_OPERATORS).toEqual([Eq]);
    expect(UPDATED_OPERATORS).toEqual([Eq, Gt, Lt, Gte, Lte]);
  });

  it("pins every suggestion entry", () => {
    expect(
      SEARCH_FILTER_KEYS.map(({ prefix, key, label, operators }) => ({
        prefix,
        key,
        label,
        operators,
      }))
    ).toEqual([
      {
        prefix: "type:",
        key: SearchFilterKey.Type,
        label: "Type",
        operators: TYPE_OPERATORS,
      },
      {
        prefix: "@",
        key: "owner",
        label: "Owner",
        operators: [SearchFilterOperator.Eq],
      },
      {
        prefix: "status:",
        key: SearchFilterKey.Status,
        label: "Status",
        operators: STATUS_OPERATORS,
      },
      {
        prefix: "priority:",
        key: SearchFilterKey.Priority,
        label: "Priority",
        operators: PRIORITY_OPERATORS,
      },
      {
        prefix: "project:",
        key: SearchFilterKey.Project,
        label: "Project",
        operators: PROJECT_OPERATORS,
      },
      {
        prefix: "updated:",
        key: SearchFilterKey.Updated,
        label: "Updated",
        operators: UPDATED_OPERATORS,
      },
    ]);
    const status = SEARCH_FILTER_KEYS.find(
      (entry) => entry.key === SearchFilterKey.Status
    );
    expect(status?.staticValues).toEqual(OFFERED_STATUS_VALUES);
    expect(status?.valueSource).toBe(SearchSuggestionSource.Static);
    const updated = SEARCH_FILTER_KEYS.find(
      (entry) => entry.key === SearchFilterKey.Updated
    );
    expect(updated?.staticValues).toEqual([
      "7d",
      "30d",
      "2026-01-01",
      "from..to",
    ]);
  });
});
