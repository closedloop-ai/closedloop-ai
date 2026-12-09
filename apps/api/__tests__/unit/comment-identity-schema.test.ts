import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { APPROVER_ROLE_OPTIONS, ApproverRole } from "@repo/api/src/types/user";
import { ApproverRole as GeneratedApproverRole } from "@repo/database/generated/enums";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const migrationsDir = path.join(
  repoRoot,
  "packages/database/prisma/migrations"
);
const commentIdentityMigrationPattern = /add_github_comment_identity$/;
const plaintextTokenColumnPattern = /"(access|refresh)_token"/;
const STATEMENT_SEPARATOR = ";";
const CONNECTIONS_TABLE = '"github_user_connections"';
const USERS_TABLE = '"users"';
const ROLE_COLUMN = '"role"';
const memberRolePattern = /\bMEMBER\b/;
const renameConstraintPattern = /\bRENAME CONSTRAINT\b/;

describe("GitHub comment identity schema", () => {
  it("defines provider authors and GitHub user connections with scoped constraints", () => {
    const migrationSql = readMigrationSql(commentIdentityMigrationPattern);

    expect(migrationSql).toContain(
      "CREATE TYPE \"ExternalCommentProvider\" AS ENUM ('GITHUB')"
    );
    expect(migrationSql).toContain('CREATE TABLE "external_comment_authors"');
    expect(migrationSql).toContain('CREATE TABLE "github_user_connections"');
    expect(migrationSql).toContain(
      '"scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]'
    );
    expect(migrationSql).toContain(
      'ALTER TABLE "github_comment_projections" ADD COLUMN "external_author_id" UUID'
    );
    expect(migrationSql).toContain('"access_token_encrypted" TEXT NOT NULL');
    expect(migrationSql).not.toMatch(renameConstraintPattern);
    expect(migrationSql).not.toMatch(memberRolePattern);
  });

  it("creates every index the migration ships, unique and non-unique", () => {
    const migrationSql = readMigrationSql(commentIdentityMigrationPattern);

    for (const statement of commentIdentityIndexStatements) {
      expect(migrationSql).toContain(statement);
    }
  });

  it("pins the ON DELETE action on every foreign key the migration adds", () => {
    const migrationSql = readMigrationSql(commentIdentityMigrationPattern);

    for (const statement of commentIdentityForeignKeyStatements) {
      expect(migrationSql).toContain(statement);
    }
  });

  it("keeps shadow user role compatible with the ApproverRole enum", () => {
    expect(currentUsersRoleDdl()).toContain(
      `${ROLE_COLUMN} "ApproverRole" NOT NULL DEFAULT '${ApproverRole.Engineer}'`
    );
    expect(APPROVER_ROLE_OPTIONS).toEqual(Object.values(GeneratedApproverRole));
    expect(APPROVER_ROLE_OPTIONS).not.toContain("MEMBER");
  });
  it("keeps github_user_connections encrypted-only across EVERY migration", () => {
    const offenders = readdirSync(migrationsDir)
      .filter((name) => hasPlaintextTokenColumn(readMigrationSqlByName(name)))
      .sort();

    expect(offenders).toEqual([]);
    expect(readdirSync(migrationsDir).length).toBeGreaterThan(0);
  });

  it("flags a plaintext token column whatever type it declares", () => {
    const plaintext = `ALTER TABLE ${CONNECTIONS_TABLE} ADD COLUMN "access_token" VARCHAR(255)${STATEMENT_SEPARATOR}`;
    const encrypted = `ALTER TABLE ${CONNECTIONS_TABLE} ADD COLUMN "access_token_encrypted" TEXT NOT NULL${STATEMENT_SEPARATOR}`;

    expect(hasPlaintextTokenColumn(plaintext)).toBe(true);
    expect(hasPlaintextTokenColumn(encrypted)).toBe(false);
  });
});

function connectionsStatements(sql: string): string[] {
  return sql
    .split(STATEMENT_SEPARATOR)
    .filter((statement) => statement.includes(CONNECTIONS_TABLE));
}

function readMigrationSqlByName(migrationName: string): string {
  const sqlPath = path.join(migrationsDir, migrationName, "migration.sql");
  return existsSync(sqlPath) ? readFileSync(sqlPath, "utf8") : "";
}

function readMigrationSql(namePattern: RegExp): string {
  const migrationName = readdirSync(migrationsDir).find((entry) =>
    namePattern.test(entry)
  );
  if (!migrationName) {
    throw new Error(`migration matching ${namePattern} missing`);
  }
  return readFileSync(
    path.join(migrationsDir, migrationName, "migration.sql"),
    "utf8"
  );
}

const commentIdentityIndexStatements = [
  'CREATE INDEX "external_comment_authors_organization_id_provider_normalize_idx" ON "external_comment_authors"("organization_id", "provider", "normalized_provider_login")',
  'CREATE INDEX "external_comment_authors_user_id_idx" ON "external_comment_authors"("user_id")',
  'CREATE INDEX "github_pr_review_comments_external_author_id_idx" ON "github_pr_review_comments"("external_author_id")',
  'CREATE INDEX "github_comment_projections_external_author_id_idx" ON "github_comment_projections"("external_author_id")',
  'CREATE INDEX "github_user_connections_organization_id_normalized_login_idx" ON "github_user_connections"("organization_id", "normalized_login")',
  'CREATE INDEX "github_user_connections_revoked_at_idx" ON "github_user_connections"("revoked_at")',
  'CREATE UNIQUE INDEX "external_comment_authors_organization_id_provider_provider__key" ON "external_comment_authors"("organization_id", "provider", "provider_user_id")',
  'CREATE UNIQUE INDEX "github_user_connections_organization_id_user_id_key" ON "github_user_connections"("organization_id", "user_id")',
  'CREATE UNIQUE INDEX "github_user_connections_organization_id_github_user_id_key" ON "github_user_connections"("organization_id", "github_user_id")',
] as const;

const commentIdentityForeignKeyStatements = [
  'ALTER TABLE "external_comment_authors" ADD CONSTRAINT "external_comment_authors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE',
  'ALTER TABLE "external_comment_authors" ADD CONSTRAINT "external_comment_authors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE',
  'ALTER TABLE "github_pr_review_comments" ADD CONSTRAINT "github_pr_review_comments_external_author_id_fkey" FOREIGN KEY ("external_author_id") REFERENCES "external_comment_authors"("id") ON DELETE SET NULL ON UPDATE CASCADE',
  'ALTER TABLE "github_comment_projections" ADD CONSTRAINT "github_comment_projections_external_author_id_fkey" FOREIGN KEY ("external_author_id") REFERENCES "external_comment_authors"("id") ON DELETE SET NULL ON UPDATE CASCADE',
  'ALTER TABLE "github_user_connections" ADD CONSTRAINT "github_user_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE',
  'ALTER TABLE "github_user_connections" ADD CONSTRAINT "github_user_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE',
] as const;

function hasPlaintextTokenColumn(sql: string): boolean {
  return connectionsStatements(sql).some((statement) =>
    plaintextTokenColumnPattern.test(statement)
  );
}

function currentUsersRoleDdl(): string | undefined {
  const defining: string[] = [];
  for (const migration of readdirSync(migrationsDir).sort()) {
    for (const statement of readMigrationSqlByName(migration).split(
      STATEMENT_SEPARATOR
    )) {
      if (statement.includes(USERS_TABLE) && statement.includes(ROLE_COLUMN)) {
        defining.push(statement);
      }
    }
  }
  return defining.at(-1);
}
