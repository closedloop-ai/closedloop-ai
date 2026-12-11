import { withDb } from "@repo/database";

export const GET = async () => {
  await withDb((db) => db.$queryRaw`SELECT 1`);
  return new Response("OK", { status: 200 });
};
