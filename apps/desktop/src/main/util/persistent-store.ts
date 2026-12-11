import { createRequire } from "node:module";
import path from "node:path";
import Conf from "conf";
import type ElectronStore from "electron-store";
import { z } from "zod";

const requireAtRuntime = createRequire(import.meta.url);

export type PersistentStore<T extends Record<string, unknown>> = Conf<T>;

export type PersistentStoreOptions<T extends Record<string, unknown>> = {
  name: string;
  cwd?: string;
  defaults?: T;
};

const electronStoreConstructorSchema = z.custom<typeof ElectronStore>(
  (value) => typeof value === "function"
);

export function createPersistentStore<T extends Record<string, unknown>>(
  options: PersistentStoreOptions<T>
): PersistentStore<T> {
  if (process.versions.electron !== undefined) {
    const ElectronStoreConstructor = loadElectronStore();
    return new ElectronStoreConstructor<T>({
      name: options.name,
      cwd: options.cwd,
      defaults: options.defaults,
    });
  }
  const { cwd } = options;
  if (cwd === undefined || !path.isAbsolute(cwd)) {
    throw new PersistentStoreCwdRequiredError(options.name);
  }
  return new Conf<T>({
    configName: options.name,
    cwd,
    defaults: options.defaults,
  });
}

export class PersistentStoreCwdRequiredError extends Error {
  readonly storeName: string;

  constructor(storeName: string) {
    super(
      `Persistent store "${storeName}" needs an absolute cwd outside the Electron main process`
    );
    this.name = "PersistentStoreCwdRequiredError";
    this.storeName = storeName;
  }
}

function loadElectronStore(): typeof ElectronStore {
  return electronStoreConstructorSchema.parse(
    requireAtRuntime("electron-store")
  );
}
