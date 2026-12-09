import path from "node:path";

const packageDir = path.resolve(import.meta.dirname, "..");

export default {
  schema: path.join(packageDir, "prisma", "schema.prisma"),
  migrations: {
    path: path.join(packageDir, "prisma", "migrations"),
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
};
