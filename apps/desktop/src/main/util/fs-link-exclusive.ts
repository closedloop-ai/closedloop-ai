import fs from "node:fs";

export function linkExclusive(
  stagingPath: string,
  targetPath: string
): boolean {
  try {
    fs.linkSync(stagingPath, targetPath);
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      typeof error.code === "string" &&
      error.code === "EEXIST"
    ) {
      return false;
    }
    throw error;
  }
}
