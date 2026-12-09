import { generateFiles } from "fumadocs-openapi";
import { openapi } from "@/lib/openapi";

async function main() {
  await generateFiles({
    input: openapi,
    output: "./content/docs/api-reference",
    per: "operation",
    groupBy: "tag",
    includeDescription: true,
  });
}

main().catch((error: unknown) => {
  process.exitCode = 1;
  throw error;
});
