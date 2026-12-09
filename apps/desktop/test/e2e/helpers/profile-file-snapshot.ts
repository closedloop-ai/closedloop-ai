import fs from "node:fs";
import path from "node:path";

export function snapshotProfileFiles(
  dir: string,
  fileNames: readonly string[]
): () => void {
  const saved = fileNames.map((name) => {
    const filePath = path.join(dir, name);
    return {
      filePath,
      contents: fs.existsSync(filePath) ? fs.readFileSync(filePath) : null,
    };
  });
  return () => {
    for (const { filePath, contents } of saved) {
      if (contents === null) {
        fs.rmSync(filePath, { force: true });
      } else {
        fs.writeFileSync(filePath, contents);
      }
    }
  };
}
