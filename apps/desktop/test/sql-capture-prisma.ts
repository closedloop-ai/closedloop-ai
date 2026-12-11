import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

export function makeSqlCapturePrisma(
  query: (sql: string, parameters: unknown[]) => unknown[]
): DesktopPrisma {
  const client = {
    $queryRawUnsafe: (sql: string, ...parameters: unknown[]) =>
      Promise.resolve(query(sql, parameters)),
  };
  return {
    client,
    read: (read: (reader: typeof client) => Promise<unknown>) => read(client),
  } as unknown as DesktopPrisma;
}

export async function captureEmittedStatements(
  run: (prisma: DesktopPrisma) => Promise<unknown>,
  rows: (sql: string, parameters: unknown[]) => unknown[] = () => []
): Promise<string[]> {
  const statements: string[] = [];
  const prisma = makeSqlCapturePrisma((sql, parameters) => {
    statements.push(sql);
    return rows(sql, parameters);
  });
  await run(prisma);
  if (statements.length === 0) {
    throw new Error("no SQL was emitted by the read under capture");
  }
  return statements;
}
