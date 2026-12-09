import { expect, test } from "@playwright/test";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";

const DIAGNOSTICS_CHANNEL = "desktop:db:get-diagnostics";
const REJECTION_REASON = "ISS-7599 diagnostics read refused";
const DIAGNOSTICS_HEADING = "Diagnostics";
const IPC_WRAPPER_PHRASE = "invoking remote method";

test.describe("Diagnostics IPC error text (ISS-7599)", () => {
  test("renders the reason without Electron's channel-name wrapper", async () => {
    const launched = await launchDesktopApp({
      userDataPrefix: "desktop-iss7599-ipc-error-",
    });
    const { app, page, pageErrors, cleanup } = launched;

    try {
      await app.evaluate(
        ({ ipcMain }, { channel, reason }) => {
          ipcMain.removeHandler(channel);
          ipcMain.handle(channel, () => {
            throw new Error(reason);
          });
        },
        { channel: DIAGNOSTICS_CHANNEL, reason: REJECTION_REASON }
      );

      const rawMessage = await page.evaluate(async () => {
        const globalScope: object = window;
        const api: DiagnosticsBridgeProbe = Reflect.get(
          globalScope,
          "desktopApi"
        );
        try {
          await api.db.getDiagnostics();
          return "";
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      });
      expect(rawMessage).toContain(IPC_WRAPPER_PHRASE);
      expect(rawMessage).toContain(DIAGNOSTICS_CHANNEL);
      expect(rawMessage).toContain(REJECTION_REASON);

      await gotoNav(page, "diagnostics");
      await expect(
        page.getByRole("heading", { name: DIAGNOSTICS_HEADING })
      ).toBeVisible({ timeout: 20_000 });

      const alert = page
        .getByRole("alert")
        .filter({ hasText: REJECTION_REASON });
      await expect(alert).toBeVisible({ timeout: 20_000 });

      const alertText = (await alert.innerText()).trim();
      expect(alertText).not.toContain(IPC_WRAPPER_PHRASE);
      expect(alertText).not.toContain(DIAGNOSTICS_CHANNEL);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});

type DiagnosticsBridgeProbe = {
  db: { getDiagnostics: () => Promise<unknown> };
};
