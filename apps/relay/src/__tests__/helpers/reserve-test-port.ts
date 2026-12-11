import { createServer } from "node:net";

export async function reserveTestPort(
  base: number,
  span: number,
  attempts = 40
): Promise<number> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const candidate = base + Math.floor(Math.random() * span);
    if (await isPortFree(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `reserveTestPort: no free port in [${base}, ${base + span}) after ${attempts} attempts`
  );
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => {
      resolve(false);
    });
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => {
        resolve(true);
      });
    });
  });
}
