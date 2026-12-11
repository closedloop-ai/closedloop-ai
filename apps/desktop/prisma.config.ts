import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url:
      process.env.DESKTOP_DATABASE_URL ??
      "postgresql://placeholder@localhost:5432/desktop_local_placeholder",
  },
});
