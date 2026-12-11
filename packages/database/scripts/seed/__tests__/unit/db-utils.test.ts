import tls from "node:tls";
import {
  DbHealthAuthMode,
  DbHealthCheckStatus,
  DbHealthHostType,
  DbHealthSource,
  DbHealthSslMode,
  DbHealthTransportError,
} from "@repo/api/src/types/db-health";
import { describe, expect, it } from "vitest";
import {
  classifyDatabaseTransport,
  matchesProductionHostPattern,
  PRODUCTION_HOST_PATTERNS,
  resolveSslOption,
} from "../../../db-utils";
import { AWS_RDS_CA_BUNDLE } from "../../../rds-ca-bundle";

function matchesDatabaseUrl(rawUrl: string): string | null {
  const url = new URL(rawUrl);
  return matchesProductionHostPattern(url.hostname);
}

describe("matchesProductionHostPattern — production hostnames", () => {
  it("matches a example-prod hostname", () => {
    const result = matchesProductionHostPattern("db.example-prod");
    expect(result).toBe("example-prod");
  });

  it("matches a hostname that IS the bare example-prod pattern", () => {
    const result = matchesProductionHostPattern("example-prod");
    expect(result).toBe("example-prod");
  });

  it("matches a hostname ending with .example-prod as a segment", () => {
    const result = matchesProductionHostPattern("my-project.example-prod");
    expect(result).toBe("example-prod");
  });

  it("matches a hostname containing .example-prod. as a dot-delimited segment", () => {
    const result = matchesProductionHostPattern(
      "shard.example-prod.db.example"
    );
    expect(result).toBe("example-prod");
  });

  it("matches a hostname containing .prod. as a literal substring", () => {
    const result = matchesProductionHostPattern("db.prod.example.com");
    expect(result).toBe(".prod.");
  });

  it("matches a hostname containing 'production'", () => {
    const result = matchesProductionHostPattern("db.production");
    expect(result).toBe("production");
  });

  it("matches a hostname that IS 'production'", () => {
    const result = matchesProductionHostPattern("production");
    expect(result).toBe("production");
  });

  it("matches a hostname starting with prod- as a literal prefix pattern", () => {
    const result = matchesProductionHostPattern("prod-db.internal.example.com");
    expect(result).toBe("prod-");
  });

  it("matches prod-replica style hostnames", () => {
    const result = matchesProductionHostPattern("prod-replica.db.example.com");
    expect(result).toBe("prod-");
  });

  it("returns the first matched pattern when multiple patterns would match", () => {
    const result = matchesProductionHostPattern("db.prod.example-prod");
    expect(result).toBe("example-prod");
  });

  it("covers all patterns defined in PRODUCTION_HOST_PATTERNS", () => {
    const hostPerPattern: Record<string, string> = {
      "example-prod": "db.example-prod",
      ".prod.": "host.prod.example.com",
      production: "db.production",
      "prod-": "prod-db.example.com",
    };

    for (const pattern of PRODUCTION_HOST_PATTERNS) {
      const host = hostPerPattern[pattern];
      expect(
        host,
        `No test hostname defined for pattern "${pattern}"`
      ).toBeDefined();
      expect(matchesProductionHostPattern(host)).toBe(pattern);
    }
  });
});

describe("matchesProductionHostPattern — local / safe hostnames", () => {
  it("returns null for 'localhost'", () => {
    expect(matchesProductionHostPattern("localhost")).toBeNull();
  });

  it("returns null for '127.0.0.1'", () => {
    expect(matchesProductionHostPattern("127.0.0.1")).toBeNull();
  });

  it("returns null for '::1'", () => {
    expect(matchesProductionHostPattern("::1")).toBeNull();
  });

  it("returns null for a staging hostname that does not match any pattern", () => {
    expect(matchesProductionHostPattern("staging-db.example.com")).toBeNull();
  });

  it("returns null for a dev hostname", () => {
    expect(matchesProductionHostPattern("dev-db.internal")).toBeNull();
  });
});

describe("matchesProductionHostPattern — fail-closed over-rejection", () => {
  it("matches a leading-segment production host (production.rds.amazonaws.com)", () => {
    expect(matchesProductionHostPattern("production.rds.amazonaws.com")).toBe(
      "production"
    );
  });

  it("matches a leading-segment example-prod host (example-prod.eu.rds.amazonaws.com)", () => {
    expect(
      matchesProductionHostPattern("example-prod.eu.rds.amazonaws.com")
    ).toBe("example-prod");
  });

  it("matches an embedded 'production' substring (example-production-db.aws.com)", () => {
    expect(matchesProductionHostPattern("example-production-db.aws.com")).toBe(
      "example-prod"
    );
  });

  it("matches 'production' as a hyphenated infix (myproduction-test.db)", () => {
    expect(matchesProductionHostPattern("myproduction-test.db")).toBe(
      "production"
    );
  });
});

describe("matchesProductionHostPattern — DATABASE_URL hostname extraction", () => {
  it("detects a production host extracted from a DATABASE_URL", () => {
    const result = matchesDatabaseUrl(
      "postgresql://user:pass@db.example-prod:5432/mydb"
    );
    expect(result).toBe("example-prod");
  });

  it("detects .prod. in a DATABASE_URL hostname", () => {
    const result = matchesDatabaseUrl(
      "postgresql://user:pass@host.prod.example.com:5432/mydb"
    );
    expect(result).toBe(".prod.");
  });

  it("returns null for a localhost DATABASE_URL", () => {
    const result = matchesDatabaseUrl(
      "postgresql://user:pass@localhost:5432/mydb"
    );
    expect(result).toBeNull();
  });

  it("returns null for a 127.0.0.1 DATABASE_URL", () => {
    const result = matchesDatabaseUrl(
      "postgresql://user:pass@127.0.0.1:5432/mydb"
    );
    expect(result).toBeNull();
  });
});

describe("matchesProductionHostPattern — edge cases", () => {
  it("returns null for an empty string", () => {
    expect(matchesProductionHostPattern("")).toBeNull();
  });

  it("returns null for a single dot", () => {
    expect(matchesProductionHostPattern(".")).toBeNull();
  });

  it("returns null for a hostname with numeric segments only", () => {
    expect(matchesProductionHostPattern("10.0.0.1")).toBeNull();
  });

  it("matches uppercase production hostnames case-insensitively", () => {
    expect(matchesProductionHostPattern("PRODUCTION")).toBe("production");
    expect(matchesProductionHostPattern("DB.PROD.EXAMPLE.COM")).toBe(".prod.");
  });

  it("does not match 'prod' without a dash suffix or dot prefix when it's an infix", () => {
    expect(matchesProductionHostPattern("myproddb.example.com")).toBeNull();
  });

  it("matches a very long production hostname that ends with .example-prod", () => {
    const hostname = "a.b.c.d.e.f.g.example-prod";
    expect(matchesProductionHostPattern(hostname)).toBe("example-prod");
  });
});

describe("resolveSslOption — verification policy", () => {
  it("disables TLS for localhost regardless of other options", () => {
    expect(
      resolveSslOption({
        isLocalhost: true,
        sslmode: null,
        allowInsecure: true,
      })
    ).toBe(false);
  });

  it("disables TLS for sslmode=disable", () => {
    expect(
      resolveSslOption({
        isLocalhost: false,
        sslmode: "disable",
        allowInsecure: false,
      })
    ).toBe(false);
  });

  it("verifies the server cert by default on the IAM/production path", () => {
    const ssl = resolveSslOption({
      isLocalhost: false,
      sslmode: null,
      allowInsecure: false,
    });
    expect(ssl).not.toBe(false);
    if (ssl === false) {
      throw new Error("expected verifying SSL option");
    }
    expect(ssl.rejectUnauthorized).toBe(true);
    expect(Array.isArray(ssl.ca)).toBe(true);
    expect(ssl.ca).toContain(AWS_RDS_CA_BUNDLE);
    for (const root of tls.rootCertificates) {
      expect(ssl.ca).toContain(root);
    }
  });

  it("opts into unverified TLS only when allowInsecure is set (ALLOW_INSECURE_SSL=1)", () => {
    expect(
      resolveSslOption({
        isLocalhost: false,
        sslmode: null,
        allowInsecure: true,
      })
    ).toEqual({ rejectUnauthorized: false });
  });
});

describe("classifyDatabaseTransport — runtime health posture", () => {
  it("classifies DATABASE_URL RDS verified TLS as healthy", () => {
    expect(
      classifyDatabaseTransport({
        databaseUrl:
          "postgresql://user:pass@stage-db.abc123.us-east-1.rds.amazonaws.com:5432/app",
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Ok,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Verified,
      authMode: DbHealthAuthMode.Password,
      source: DbHealthSource.DatabaseUrl,
      verifiedRdsTls: true,
    });
  });

  it("classifies DATABASE_URL localhost as disabled TLS and not RDS", () => {
    expect(
      classifyDatabaseTransport({
        databaseUrl: "postgresql://user:pass@localhost:5432/app",
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Localhost,
      sslMode: DbHealthSslMode.Disabled,
      error: DbHealthTransportError.TlsDisabled,
      verifiedRdsTls: false,
    });
  });

  it("classifies DATABASE_URL sslmode=disable as disabled TLS", () => {
    expect(
      classifyDatabaseTransport({
        databaseUrl:
          "postgresql://user:pass@stage-db.abc123.us-east-1.rds.amazonaws.com:5432/app?sslmode=disable",
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Disabled,
      error: DbHealthTransportError.TlsDisabled,
      verifiedRdsTls: false,
    });
  });

  it("classifies DATABASE_URL ALLOW_INSECURE_SSL as insecure TLS", () => {
    expect(
      classifyDatabaseTransport({
        databaseUrl:
          "postgresql://user:pass@stage-db.abc123.us-east-1.rds.amazonaws.com:5432/app",
        allowInsecureSsl: true,
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Insecure,
      error: DbHealthTransportError.TlsInsecure,
      verifiedRdsTls: false,
    });
  });

  it("classifies PGHOST/IAM RDS verified TLS as healthy", () => {
    expect(
      classifyDatabaseTransport({
        pgHost: "stage-db.abc123.us-east-1.rds.amazonaws.com",
        pgUser: "app_user",
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Ok,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Verified,
      authMode: DbHealthAuthMode.Iam,
      source: DbHealthSource.PgHostIam,
      verifiedRdsTls: true,
    });
  });

  it("classifies PGHOST/IAM without PGDATABASE, which the pool defaults", () => {
    expect(
      classifyDatabaseTransport({
        pgHost: "stage-db.abc123.us-east-1.rds.amazonaws.com",
        pgUser: "app_user",
        allowInsecureSsl: true,
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Insecure,
      source: DbHealthSource.PgHostIam,
      verifiedRdsTls: false,
    });
  });

  it("classifies PGHOST/IAM ALLOW_INSECURE_SSL as insecure TLS", () => {
    expect(
      classifyDatabaseTransport({
        pgHost: "stage-db.abc123.us-east-1.rds.amazonaws.com",
        pgUser: "app_user",
        allowInsecureSsl: true,
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Insecure,
      error: DbHealthTransportError.TlsInsecure,
      verifiedRdsTls: false,
    });
  });

  it("classifies PGHOST/IAM localhost as disabled TLS", () => {
    expect(
      classifyDatabaseTransport({
        pgHost: "localhost",
        pgUser: "app_user",
        allowInsecureSsl: true,
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Localhost,
      sslMode: DbHealthSslMode.Disabled,
      error: DbHealthTransportError.TlsDisabled,
      verifiedRdsTls: false,
    });
  });

  it("classifies bracketed IPv6 PGHOST/IAM localhost as localhost", () => {
    expect(
      classifyDatabaseTransport({
        pgHost: "[::1]",
        pgUser: "app_user",
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Localhost,
      sslMode: DbHealthSslMode.Disabled,
      error: DbHealthTransportError.TlsDisabled,
      verifiedRdsTls: false,
    });
  });

  it("classifies PGHOST/IAM non-RDS as not RDS", () => {
    expect(
      classifyDatabaseTransport({
        pgHost: "db.example.com",
        pgUser: "app_user",
      })
    ).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Other,
      sslMode: DbHealthSslMode.Verified,
      error: DbHealthTransportError.NotRds,
      verifiedRdsTls: false,
    });
  });

  it("classifies missing or invalid runtime DB inputs as unknown posture", () => {
    for (const input of [
      {},
      { databaseUrl: "not a url" },
      { pgHost: "stage-db.abc123.us-east-1.rds.amazonaws.com" },
    ]) {
      expect(classifyDatabaseTransport(input)).toMatchObject({
        status: DbHealthCheckStatus.Error,
        hostType: DbHealthHostType.Unknown,
        sslMode: DbHealthSslMode.Unknown,
        authMode: DbHealthAuthMode.Unknown,
        source: DbHealthSource.Unknown,
        error: DbHealthTransportError.UnknownPosture,
        verifiedRdsTls: false,
      });
    }
  });
});
