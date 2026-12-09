import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app";

const DOC_SYNC_SOCKET_ORIGINS = [
  "wss://doc-sync.closedloop.ai",
  "wss://doc-sync.stage.example",
];

test("packaged renderer admits collaboration connections and blocks unrelated hosts", async () => {
  const { page, cleanup } = await launchDesktopApp({
    userDataPrefix: "desktop-csp-collaboration-",
  });
  try {
    const violations = await page.evaluate(async (docSyncOrigins) => {
      const blocked: string[] = [];
      let resolveControl: () => void = () => {};
      const control = new Promise<void>((resolve) => {
        resolveControl = resolve;
      });
      const listener = (event: SecurityPolicyViolationEvent) => {
        if (event.effectiveDirective === "connect-src") {
          blocked.push(event.blockedURI);
          if (event.blockedURI.includes("collaboration-control.invalid")) {
            resolveControl();
          }
        }
      };
      document.addEventListener("securitypolicyviolation", listener);
      const sockets = docSyncOrigins.map(
        (origin) => new WebSocket(`${origin}/csp-probe`)
      );
      fetch("https://collaboration-control.invalid/probe").catch(() => {});
      await Promise.race([
        control,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error("CSP control was not enforced")),
            15_000
          )
        ),
      ]);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      for (const socket of sockets) {
        socket.close();
      }
      document.removeEventListener("securitypolicyviolation", listener);
      return blocked;
    }, DOC_SYNC_SOCKET_ORIGINS);
    expect(
      violations.some((url) =>
        url.startsWith("https://collaboration-control.invalid")
      )
    ).toBe(true);
    expect(
      violations.filter((url) =>
        DOC_SYNC_SOCKET_ORIGINS.some((origin) => url.startsWith(origin))
      )
    ).toEqual([]);
  } finally {
    await cleanup();
  }
});
