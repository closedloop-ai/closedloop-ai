import { describe, expect, it } from "vitest";
import {
  PrismaMigrateDeployErrorCode,
  sanitizeOperatorCliOutput,
} from "../scripts/migrate-deploy-recovery";
import { makeDeployError } from "./test-helpers/deploy-error";

const ENDPOINT_HOST = "stage-db.cluster-c9v1.us-east-1.rds.amazonaws.com";
const ENDPOINT_PORT = "5432";
const REDACTION_MARKER = "[redacted sensitive value]";
const MIGRATION_NAME = "20260101000000_add_widget";
const PRISMA_AUTH_FAILED_CODE = "P1000";
const PRISMA_UNREACHABLE_CODE = "P1001";
const PRISMA_REACHED_BUT_TIMED_OUT_CODE = "P1002";
const PRISMA_DATABASE_MISSING_CODE = "P1003";

function sanitizeStderr(stderr: string): string {
  return sanitizeOperatorCliOutput(makeDeployError({ stderr })) ?? "";
}

describe("sanitizeOperatorCliOutput endpoint redaction", () => {
  it.each([
    [
      PRISMA_UNREACHABLE_CODE,
      `Error: ${PRISMA_UNREACHABLE_CODE}: Can't reach database server at ${ENDPOINT_HOST}:${ENDPOINT_PORT}`,
      PRISMA_UNREACHABLE_CODE,
    ],
    [
      `${PRISMA_UNREACHABLE_CODE} (backtick-quoted host and port)`,
      `Error: ${PRISMA_UNREACHABLE_CODE}: Can't reach database server at \`${ENDPOINT_HOST}\`:\`${ENDPOINT_PORT}\`\n\nPlease make sure your database server is running at \`${ENDPOINT_HOST}\`:\`${ENDPOINT_PORT}\`.`,
      PRISMA_UNREACHABLE_CODE,
    ],
    [
      PRISMA_REACHED_BUT_TIMED_OUT_CODE,
      `Error: ${PRISMA_REACHED_BUT_TIMED_OUT_CODE}: The database server at \`${ENDPOINT_HOST}:${ENDPOINT_PORT}\` was reached but timed out.`,
      PRISMA_REACHED_BUT_TIMED_OUT_CODE,
    ],
    [
      PRISMA_DATABASE_MISSING_CODE,
      `Error: ${PRISMA_DATABASE_MISSING_CODE}: Database \`closedloop.public\` does not exist on the database server at \`${ENDPOINT_HOST}:${ENDPOINT_PORT}\`.`,
      PRISMA_DATABASE_MISSING_CODE,
    ],
    [
      `${PRISMA_AUTH_FAILED_CODE} (host with no port)`,
      `Error: ${PRISMA_AUTH_FAILED_CODE}: Authentication failed against database server at \`${ENDPOINT_HOST}\`, the provided database credentials for \`vercel_iam\` are not valid.`,
      PRISMA_AUTH_FAILED_CODE,
    ],
    [
      "a libpq connection failure nested in a Database error",
      `Error: ${PrismaMigrateDeployErrorCode.UserDefinedInvariant}\nDatabase error:\nERROR: connection to server at "${ENDPOINT_HOST}" port ${ENDPOINT_PORT} failed`,
      PrismaMigrateDeployErrorCode.UserDefinedInvariant,
    ],
  ])(
    "redacts the endpoint %s reports, keeping the code",
    (_shape, stderr, code) => {
      const sanitized = sanitizeStderr(stderr);

      expect(sanitized).not.toContain(ENDPOINT_HOST);
      expect(sanitized).toContain(REDACTION_MARKER);
      expect(sanitized).toContain(code);
    }
  );

  it("leaves diagnostic text that merely follows the word `at` alone", () => {
    const sanitized = sanitizeStderr(
      `Error: ${PrismaMigrateDeployErrorCode.MigrationFailedToApply}\nMigration name: ${MIGRATION_NAME}\nDatabase error:\nERROR: syntax error at or near "SELCT"\n  at schema.prisma:12`
    );

    expect(sanitized).toContain(MIGRATION_NAME);
    expect(sanitized).toContain('at or near "SELCT"');
    expect(sanitized).toContain("schema.prisma:12");
    expect(sanitized).not.toContain(REDACTION_MARKER);
  });
});

describe("sanitizeOperatorCliOutput diagnosis extraction", () => {
  const NOISY_STDERR = `Error: ${PrismaMigrateDeployErrorCode.FailedMigration}\n${"connection pool advisory notice ".repeat(30)}`;

  it("keeps the migration name that arrives on stdout past the bound", () => {
    const captured = sanitizeOperatorCliOutput(
      makeDeployError({
        stderr: NOISY_STDERR,
        stdout: `Applying migration ${MIGRATION_NAME}\n`,
      })
    );

    expect(captured).toContain(MIGRATION_NAME);
    expect(captured).toContain(PrismaMigrateDeployErrorCode.FailedMigration);
    expect(captured?.length).toBeLessThan(NOISY_STDERR.length);
  });

  it("sanitizes the diagnosis lines it appends past the bound", () => {
    const captured = sanitizeOperatorCliOutput(
      makeDeployError({
        stderr: NOISY_STDERR,
        stdout: `Error: ${PRISMA_UNREACHABLE_CODE}: Can't reach database server at ${ENDPOINT_HOST}:${ENDPOINT_PORT}\n`,
      })
    );

    expect(captured).toContain(PRISMA_UNREACHABLE_CODE);
    expect(captured).not.toContain(ENDPOINT_HOST);
    expect(captured).toContain(REDACTION_MARKER);
  });
});
