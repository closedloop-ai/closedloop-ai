export type KeychainItem = {
  service: string;
  account: string;
  label: string;
};

export type KeychainBackend = {
  read(item: KeychainItem): string | null;
  write(item: KeychainItem, secret: string): void;
  delete(item: KeychainItem): void;
};

export const DAEMON_KEYCHAIN_SERVICE = "ai.closedloop.daemon";

export const DAEMON_STORE_KEY_ITEM: KeychainItem = {
  service: DAEMON_KEYCHAIN_SERVICE,
  account: "store-encryption-key",
  label: "ClosedLoop Daemon store encryption key",
};
