import { describe, expect, it } from "vitest";
import { readIamAuthConfig } from "../scripts/iam-database-url";

const REQUIRED_ENV = {
  AWS_REGION: "us-east-1",
  PGHOST: "stage.rds.amazonaws.com",
  PGUSER: "vercel_iam",
  PGDATABASE: "closedloop",
} satisfies NodeJS.ProcessEnv;

const COMPLETE_ENV = {
  ...REQUIRED_ENV,
  AWS_ROLE_ARN: "arn:aws:iam::1:role/vercel",
} satisfies NodeJS.ProcessEnv;

describe("readIamAuthConfig", () => {
  it("defaults the port when none is set", () => {
    expect(readIamAuthConfig({ ...COMPLETE_ENV })).toEqual({
      roleArn: COMPLETE_ENV.AWS_ROLE_ARN,
      region: COMPLETE_ENV.AWS_REGION,
      host: COMPLETE_ENV.PGHOST,
      port: "5432",
      user: COMPLETE_ENV.PGUSER,
      database: COMPLETE_ENV.PGDATABASE,
    });
  });

  it("honors an explicit port", () => {
    expect(readIamAuthConfig({ ...COMPLETE_ENV, PGPORT: "6543" })?.port).toBe(
      "6543"
    );
  });

  for (const missing of Object.keys(REQUIRED_ENV)) {
    it(`returns null when ${missing} is missing`, () => {
      const env: NodeJS.ProcessEnv = { ...COMPLETE_ENV };
      Reflect.deleteProperty(env, missing);

      expect(readIamAuthConfig(env)).toBeNull();
    });
  }

  it("is configured without AWS_ROLE_ARN, leaving the role unset", () => {
    expect(readIamAuthConfig({ ...REQUIRED_ENV })).toEqual({
      roleArn: undefined,
      region: "us-east-1",
      host: "stage.rds.amazonaws.com",
      port: "5432",
      user: "vercel_iam",
      database: "closedloop",
    });
  });

  it("treats an empty value as missing rather than connecting to nothing", () => {
    expect(readIamAuthConfig({ ...COMPLETE_ENV, PGHOST: "" })).toBeNull();
  });

  it("connects as MIGRATE_PGUSER when it is set", () => {
    expect(
      readIamAuthConfig({ ...COMPLETE_ENV, MIGRATE_PGUSER: "vercel_migrator" })
        ?.user
    ).toBe("vercel_migrator");
  });

  it("falls back to PGUSER when MIGRATE_PGUSER is unset or empty", () => {
    expect(readIamAuthConfig({ ...COMPLETE_ENV })?.user).toBe("vercel_iam");
    expect(
      readIamAuthConfig({ ...COMPLETE_ENV, MIGRATE_PGUSER: "" })?.user
    ).toBe("vercel_iam");
  });

  it("is configured by MIGRATE_PGUSER alone when PGUSER is missing", () => {
    const env: NodeJS.ProcessEnv = {
      ...COMPLETE_ENV,
      MIGRATE_PGUSER: "vercel_migrator",
    };
    Reflect.deleteProperty(env, "PGUSER");

    expect(readIamAuthConfig(env)?.user).toBe("vercel_migrator");
  });
});
