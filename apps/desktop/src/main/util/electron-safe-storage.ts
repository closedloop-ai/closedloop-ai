import { z } from "zod";
import { loadElectronMainModule } from "./electron-main-module.js";

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

const safeStorageSchema = z.custom<SafeStorageLike>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "isEncryptionAvailable") === "function" &&
    typeof Reflect.get(value, "encryptString") === "function" &&
    typeof Reflect.get(value, "decryptString") === "function"
);

const electronSafeStorageModuleSchema = z.object({
  safeStorage: safeStorageSchema,
});

export function getElectronSafeStorage(
  override: SafeStorageLike | undefined,
  ownerName: string
): SafeStorageLike {
  if (override) {
    return override;
  }
  const parsed = electronSafeStorageModuleSchema.safeParse(
    loadElectronMainModule()
  );
  if (parsed.success) {
    return parsed.data.safeStorage;
  }
  throw new Error(
    `${ownerName} requires Electron main process or options.safeStorage`
  );
}
