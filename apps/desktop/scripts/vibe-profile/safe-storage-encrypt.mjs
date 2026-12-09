import { app, safeStorage } from "electron";

const PAYLOAD_ENV = "VIBE_SAFE_STORAGE_PAYLOAD";

app.setName("Closedloop");
app.dock?.hide();
if (process.platform === "linux") {
  safeStorage.setUsePlainTextEncryption(true);
}

app
  .whenReady()
  .then(() => {
    const raw = process.env[PAYLOAD_ENV];
    if (!raw) {
      throw new Error(`${PAYLOAD_ENV} is not set`);
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Electron safeStorage is unavailable");
    }
    const payload = JSON.parse(raw);
    const encrypt = (value) =>
      safeStorage.encryptString(value).toString("base64");
    process.stdout.write(
      `${JSON.stringify({
        session: encrypt(payload.serializedSession),
        signingKey: encrypt(payload.privateKeyPkcs8Pem),
      })}\n`
    );
    app.exit(0);
  })
  .catch((error) => {
    process.stderr.write(
      `safe-storage-encrypt: ${error instanceof Error ? error.message : String(error)}\n`
    );
    app.exit(1);
  });
