import { beforeEach } from "vitest";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../components/dashboard/dashboard-storage-keys";

beforeEach(() => {
  try {
    globalThis.localStorage?.setItem(
      dashboardOnboardedStorageKey,
      DASHBOARD_FLAG_SET
    );
  } catch {}
});
