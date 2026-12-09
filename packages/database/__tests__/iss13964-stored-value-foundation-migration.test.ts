import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const FOUNDATION = "20261113120000_iss13964_stored_value_foundation";
const SESSION_LINK_FACTS_COLUMNS =
  "20261113120050_iss13964_stored_value_session_link_facts_columns";
const SESSION_LINK_FACTS =
  "20261113120100_iss13964_stored_value_session_link_facts_triggers";
const SESSION_LINK_FACTS_ENQUEUE =
  "20261113120200_iss13964_stored_value_session_link_facts_v1";
const WHITESPACE_G = /\s+/g;
const DOLLAR_QUOTE = "$$";
const LOCK_TIMEOUT = "SET LOCAL lock_timeout = '5s'";
const TRIGGER_NAME_RE =
  /^CREATE (?:OR REPLACE )?TRIGGER "(stored_value_mark_\w+)" AFTER (\w+) ON "(\w+)"/;
const LOCKING_RE = /advisory|FOR UPDATE|FOR SHARE|LOCK /i;
const ON_TABLE_RE = / ON "(\w+)"/;
const INSERT_INTO_G = /INSERT INTO "(\w+)"/g;
const UPDATE_OR_DELETE_RE = /\b(UPDATE|DELETE)\b "?\w/;
const VERIFIED_PUBLICATION_COLUMN =
  "20261116120000_iss13964_stored_value_verified_publication_column";
const VERIFIED_PUBLICATION_TRIGGERS = [
  {
    migration:
      "20261116120100_iss13964_stored_value_verified_publication_triggers_branch_detail",
    inputTables: ["branch_detail"],
  },
  {
    migration:
      "20261116120110_iss13964_stored_value_verified_publication_triggers_github_installation_repositories",
    inputTables: ["github_installation_repositories"],
  },
  {
    migration:
      "20261116120120_iss13964_stored_value_verified_publication_triggers_github_installations",
    inputTables: ["github_installations"],
  },
  {
    migration:
      "20261116120130_iss13964_stored_value_verified_publication_triggers_pull_request_detail",
    inputTables: ["pull_request_detail"],
  },
];
const VERIFIED_PUBLICATION_ENQUEUE =
  "20261116120200_iss13964_stored_value_verified_publication_v1";
const REPOSITORY_AUTHORITY_COLUMN =
  "20261116224000_iss13964_stored_value_repository_authority_column";
const REPOSITORY_AUTHORITY_TRIGGERS = [
  "branch_detail",
  "github_installation_repositories",
  "github_installations",
  "github_observed_repository",
  "public_repositories",
  "pull_request_detail",
].map((table, index) => ({
  migration: `202611162241${index}0_iss13964_stored_value_repository_authority_triggers_${table}`,
  inputTables: [table],
}));
const REPOSITORY_AUTHORITY_ENQUEUE =
  "20261116224200_iss13964_stored_value_repository_authority_v1";
const PULL_REQUEST_AND_CHANGES_COLUMNS =
  "20261117160000_iss13964_stored_value_pull_request_and_changes_columns";
const PULL_REQUEST_AND_CHANGES_TRIGGERS = [
  "artifacts",
  "branch_detail",
  "branch_file_changes",
  "github_installation_repositories",
  "github_installations",
  "pull_request_detail",
].map((table, index) => ({
  migration: `202611171601${index}0_iss13964_stored_value_pull_request_and_changes_triggers_${table}`,
  inputTables: [table],
}));
const PULL_REQUEST_AND_CHANGES_ENQUEUE =
  "20261117160200_iss13964_stored_value_pull_request_and_changes_v1";
const LAST_ACTIVITY_TRIGGERS = [
  "artifact_links",
  "artifacts",
  "branch_activity_atoms",
  "branch_detail",
  "pull_request_detail",
  "session_detail",
].map((table, index) => ({
  migration: `202611172000${index}0_iss13964_stored_value_last_activity_triggers_${table}`,
  inputTables: [table],
}));
const LAST_ACTIVITY_ENQUEUE =
  "20261117200100_iss13964_stored_value_last_activity_v1";
const PRE_SWITCH_SWEEPS = [
  { key: "last_activity", enqueue: LAST_ACTIVITY_ENQUEUE },
  {
    key: "pull_request_and_changes",
    enqueue: PULL_REQUEST_AND_CHANGES_ENQUEUE,
  },
  { key: "repository_authority", enqueue: REPOSITORY_AUTHORITY_ENQUEUE },
  { key: "session_link_facts", enqueue: SESSION_LINK_FACTS_ENQUEUE },
  { key: "verified_publication", enqueue: VERIFIED_PUBLICATION_ENQUEUE },
].map(({ key, enqueue }, index) => ({
  migration: `202611182100${index}0_iss13964_stored_value_pre_switch_sweep_${key}`,
  enqueue,
}));
const ENQUEUE_PREFIX = 'INSERT INTO "stored_value_queue"';
const REPLACE_TRIGGER_PREFIX = 'CREATE OR REPLACE TRIGGER "stored_value_mark_';

describe.each([
  FOUNDATION,
  SESSION_LINK_FACTS_COLUMNS,
  SESSION_LINK_FACTS,
  SESSION_LINK_FACTS_ENQUEUE,
  VERIFIED_PUBLICATION_COLUMN,
  ...VERIFIED_PUBLICATION_TRIGGERS.map(({ migration }) => migration),
  VERIFIED_PUBLICATION_ENQUEUE,
  REPOSITORY_AUTHORITY_COLUMN,
  ...REPOSITORY_AUTHORITY_TRIGGERS.map(({ migration }) => migration),
  REPOSITORY_AUTHORITY_ENQUEUE,
  PULL_REQUEST_AND_CHANGES_COLUMNS,
  ...PULL_REQUEST_AND_CHANGES_TRIGGERS.map(({ migration }) => migration),
  PULL_REQUEST_AND_CHANGES_ENQUEUE,
  ...LAST_ACTIVITY_TRIGGERS.map(({ migration }) => migration),
  LAST_ACTIVITY_ENQUEUE,
  ...PRE_SWITCH_SWEEPS.map(({ migration }) => migration),
])("%s migration DDL", (name) => {
  it("is one explicit transaction under a lock timeout", () => {
    const statements = statementsOf(name);
    expect(statements.slice(0, 2)).toEqual(["BEGIN", LOCK_TIMEOUT]);
    expect(statements.at(-1)).toBe("COMMIT");
    expect(
      statements.filter((statement) => statement === "BEGIN")
    ).toHaveLength(1);
  });
});

describe(`${FOUNDATION} migration DDL`, () => {
  const statements = statementsOf(FOUNDATION);

  it("gives the mark table a surrogate key only: no unique key and no foreign key", () => {
    const marks = statements.find((statement) =>
      statement.startsWith('CREATE TABLE "stored_value_marks"')
    );
    expect(marks).toContain('PRIMARY KEY ("id")');
    expect(marks).not.toContain("REFERENCES");
    expect(
      statements.filter(
        (statement) =>
          statement.includes('"stored_value_marks"') &&
          (statement.includes("UNIQUE") || statement.includes("FOREIGN KEY"))
      )
    ).toEqual([]);
  });

  it("keys the queue on (value, target) and indexes the claim order of unparked rows", () => {
    expect(
      statements.find((statement) =>
        statement.startsWith('CREATE TABLE "stored_value_queue"')
      )
    ).toContain('PRIMARY KEY ("value_key","target_key")');
    expect(statements).toContain(
      'CREATE INDEX IF NOT EXISTS "stored_value_queue_claimable_idx" ON "stored_value_queue"("value_key", "priority", "first_dirtied_at", "target_key") WHERE (parked_at IS NULL)'
    );
    expect(statements).toContain('CREATE SEQUENCE "stored_value_dirty_seq"');
  });

  it("defines a mark function that only inserts marks and takes no lock", () => {
    const markFunction =
      statements.find((statement) =>
        statement.startsWith('CREATE FUNCTION "stored_value_mark"()')
      ) ?? "";
    expect(markFunction).toContain("TG_OP = 'TRUNCATE'");
    expect(markFunction).not.toMatch(LOCKING_RE);
    expect(markFunction.match(INSERT_INTO_G) ?? []).toEqual([
      'INSERT INTO "stored_value_marks"',
      'INSERT INTO "stored_value_marks"',
      'INSERT INTO "stored_value_marks"',
    ]);
    expect(markFunction).not.toMatch(UPDATE_OR_DELETE_RE);
  });
});

describe(`${SESSION_LINK_FACTS_COLUMNS} migration DDL`, () => {
  it("adds the two defaulted, non-null columns and nothing else, so its ACCESS EXCLUSIVE on branch_detail is never held across a trigger's lock wait", () => {
    expect(statementsOf(SESSION_LINK_FACTS_COLUMNS).slice(2, -1)).toEqual([
      'ALTER TABLE "branch_detail" ADD COLUMN "has_wrote_session" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "session_count" INTEGER NOT NULL DEFAULT 0',
    ]);
  });
});

describe(`${VERIFIED_PUBLICATION_COLUMN} migration DDL`, () => {
  it("adds the defaulted, non-null column and nothing else", () => {
    expect(statementsOf(VERIFIED_PUBLICATION_COLUMN).slice(2, -1)).toEqual([
      'ALTER TABLE "branch_detail" ADD COLUMN "verified_publication" BOOLEAN NOT NULL DEFAULT false',
    ]);
  });
});

describe(`${REPOSITORY_AUTHORITY_COLUMN} migration DDL`, () => {
  it("adds the defaulted, non-null column and nothing else", () => {
    expect(statementsOf(REPOSITORY_AUTHORITY_COLUMN).slice(2, -1)).toEqual([
      'ALTER TABLE "branch_detail" ADD COLUMN "repository_authority_eligible" BOOLEAN NOT NULL DEFAULT false',
    ]);
  });
});

describe(`${PULL_REQUEST_AND_CHANGES_COLUMNS} migration DDL`, () => {
  it("adds the ten columns and nothing else: no foreign key, and the only non-null ones defaulted", () => {
    expect(statementsOf(PULL_REQUEST_AND_CHANGES_COLUMNS).slice(2, -1)).toEqual(
      [
        'ALTER TABLE "branch_detail" ADD COLUMN "associated_pull_request_count" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "file_change_raw_total" INTEGER, ADD COLUMN "list_pull_request_detail_id" UUID, ADD COLUMN "list_pull_request_observed" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "list_status" TEXT, ADD COLUMN "loc_additions" INTEGER, ADD COLUMN "loc_cache_additions" INTEGER, ADD COLUMN "loc_cache_deletions" INTEGER, ADD COLUMN "loc_deletions" INTEGER, ADD COLUMN "loc_files_changed" INTEGER',
      ]
    );
  });
});

describe(`${SESSION_LINK_FACTS} migration DDL`, () => {
  it("takes no lock on branch_detail", () => {
    expect(
      statementsOf(SESSION_LINK_FACTS).filter((statement) =>
        statement.includes('"branch_detail"')
      )
    ).toEqual([]);
  });
});

describe.each([
  {
    migration: SESSION_LINK_FACTS,
    inputTables: ["artifact_links", "artifacts", "session_detail"],
  },
  ...VERIFIED_PUBLICATION_TRIGGERS,
  ...REPOSITORY_AUTHORITY_TRIGGERS,
  ...PULL_REQUEST_AND_CHANGES_TRIGGERS,
  ...LAST_ACTIVITY_TRIGGERS,
])("$migration migration DDL", ({ migration, inputTables }) => {
  const statements = statementsOf(migration);

  it("installs the four statement triggers on each input table", () => {
    const triggers = statements.flatMap((statement) => {
      const match = TRIGGER_NAME_RE.exec(statement);
      return match ? [{ table: match[3], event: match[2], statement }] : [];
    });
    expect(
      [...new Set(triggers.map((trigger) => trigger.table))].sort()
    ).toEqual(inputTables);
    for (const table of inputTables) {
      expect(
        triggers
          .filter((trigger) => trigger.table === table)
          .map((trigger) => trigger.event)
          .sort()
      ).toEqual(["DELETE", "INSERT", "TRUNCATE", "UPDATE"]);
    }
    for (const trigger of triggers) {
      expect(trigger.statement).toContain("FOR EACH STATEMENT");
      expect(trigger.statement).not.toContain("FOR EACH ROW");
    }
  });

  it("is DDL only, so its locks are not held across the backfill", () => {
    expect(
      statements.filter(
        (statement) =>
          statement.startsWith("INSERT") || statement.startsWith("UPDATE")
      )
    ).toEqual([]);
  });
});

describe.each(VERIFIED_PUBLICATION_TRIGGERS)(
  "$migration migration DDL",
  ({ migration, inputTables: [table] }) => {
    it("locks one table, so it never waits on a second table's lock while holding the first", () => {
      const ddl = statementsOf(migration).slice(2, -1);
      expect(ddl).toHaveLength(8);
      expect(ddl.filter((statement) => !ON_TABLE_RE.test(statement))).toEqual(
        []
      );
      expect([
        ...new Set(ddl.map((statement) => ON_TABLE_RE.exec(statement)?.[1])),
      ]).toEqual([table]);
    });
  }
);

describe.each([
  ...REPOSITORY_AUTHORITY_TRIGGERS,
  ...PULL_REQUEST_AND_CHANGES_TRIGGERS,
  ...LAST_ACTIVITY_TRIGGERS,
])("$migration migration DDL", ({ migration, inputTables: [table] }) => {
  it("installs the four triggers of one table with CREATE OR REPLACE, dropping none, so it takes no ACCESS EXCLUSIVE lock", () => {
    const ddl = statementsOf(migration).slice(2, -1);
    expect(ddl).toHaveLength(4);
    expect(
      ddl.filter((statement) => !statement.startsWith(REPLACE_TRIGGER_PREFIX))
    ).toEqual([]);
    expect([
      ...new Set(ddl.map((statement) => ON_TABLE_RE.exec(statement)?.[1])),
    ]).toEqual([table]);
  });
});

describe.each([
  { migration: SESSION_LINK_FACTS_ENQUEUE, key: "session_link_facts" },
  { migration: VERIFIED_PUBLICATION_ENQUEUE, key: "verified_publication" },
  { migration: REPOSITORY_AUTHORITY_ENQUEUE, key: "repository_authority" },
  {
    migration: PULL_REQUEST_AND_CHANGES_ENQUEUE,
    key: "pull_request_and_changes",
  },
  { migration: LAST_ACTIVITY_ENQUEUE, key: "last_activity" },
])("$migration migration DDL", ({ migration, key }) => {
  const statements = statementsOf(migration);

  it("backfills by enqueueing every Branch at backfill priority, writing no stored column", () => {
    const enqueue = statements.filter((statement) =>
      statement.startsWith('INSERT INTO "stored_value_queue"')
    );
    expect(statements.slice(2, -1)).toEqual(enqueue);
    expect(enqueue).toHaveLength(1);
    expect(enqueue[0]).toContain(
      `'${key}', bd."artifact_id"::text, bd."organization_id", 2,`
    );
  });
});

describe.each(PRE_SWITCH_SWEEPS)(
  "$migration migration DDL",
  ({ migration, enqueue }) => {
    it("is its value's own enqueue statement and nothing else: no stored column written, no trigger", () => {
      const sweep = statementsOf(migration).slice(2, -1);
      expect(sweep).toEqual(statementsOf(enqueue).slice(2, -1));
      expect(sweep).toHaveLength(1);
      expect(sweep[0]?.startsWith(ENQUEUE_PREFIX)).toBe(true);
      expect(sweep[0]).toContain('"attempts" = 0, "parked_at" = NULL,');
    });
  }
);

function statementsOf(migration: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quoted = false;
  let inLiteral = false;
  const ddl = migrationDdl(migration);
  for (let index = 0; index < ddl.length; index++) {
    if (!inLiteral && ddl.startsWith(DOLLAR_QUOTE, index)) {
      quoted = !quoted;
      current += DOLLAR_QUOTE;
      index++;
      continue;
    }
    if (ddl[index] === "'" && !quoted) {
      inLiteral = !inLiteral;
    }
    if (ddl[index] === ";" && !quoted && !inLiteral) {
      statements.push(current);
      current = "";
      continue;
    }
    current += ddl[index];
  }
  statements.push(current);
  return statements
    .map((statement) => statement.trim().replaceAll(WHITESPACE_G, " "))
    .filter((statement) => statement.length > 0);
}
