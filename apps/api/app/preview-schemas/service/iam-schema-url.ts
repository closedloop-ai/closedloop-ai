import {
  createSchemaUrlMinter,
  readIamAuthConfig,
} from "@repo/database/scripts/iam-database-url";

export type SchemaUrls = {
  databaseUrl: string;
  refreshDatabaseUrl: () => Promise<string>;
};

export async function mintSchemaUrls(
  schema: string | null,
  env: NodeJS.ProcessEnv = process.env
): Promise<SchemaUrls | null> {
  const iamAuthConfig = readIamAuthConfig(env);
  if (!iamAuthConfig) {
    return null;
  }

  const mintSchemaUrl = createSchemaUrlMinter(iamAuthConfig);
  return {
    databaseUrl: await mintSchemaUrl(schema),
    refreshDatabaseUrl: () => mintSchemaUrl(schema),
  };
}

export const IAM_NOT_CONFIGURED_MESSAGE =
  "RDS IAM credentials are not configured: AWS_REGION, PGHOST, MIGRATE_PGUSER or PGUSER, and PGDATABASE are all required";
