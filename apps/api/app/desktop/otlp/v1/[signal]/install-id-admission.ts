import { isIPv4, isIPv6 } from "node:net";

/**
 * ISS-14431 (Perrin Upcott, 2026-12-01: "Per-IP new-id rate limit"): how many
 * installation ids one client address may introduce as Collector metric labels
 * in a window. An admitted id stays admitted for the rest of its address's
 * window; past the cap a new id is refused. The route answers such a request as
 * it would any other and only skips its Collector forward. The Grafana
 * desktop-series alert stays the backstop.
 *
 * Process-local, like every in-memory limiter in this app (apps/api serverless
 * rule): it bounds what one warm instance forwards, not the fleet. Memory is
 * bounded by both an expiry sweep and a cap on tracked addresses (oldest
 * evicted first), and each address holds at most `maxNewIds` ids.
 */
export class InstallIdAdmission {
  private readonly entries = new Map<string, AdmissionEntry>();
  private readonly maxAddresses: number;
  private readonly maxNewIds: number;
  private readonly windowMs: number;

  constructor(options: InstallIdAdmissionOptions) {
    this.maxAddresses = options.maxAddresses;
    this.maxNewIds = options.maxNewIds;
    this.windowMs = options.windowMs;
  }

  /** True when `installationId` may be forwarded for `address` at `now`. */
  admit(rawAddress: string, installationId: string, now: number): boolean {
    const address = admissionKey(rawAddress);
    this.pruneExpired(now);
    let entry = this.entries.get(address);
    if (!entry) {
      entry = {
        ids: new Set(),
        refusalNoticed: false,
        resetAt: now + this.windowMs,
      };
      this.entries.set(address, entry);
      this.pruneOldest();
    }
    if (entry.ids.has(installationId)) {
      return true;
    }
    if (entry.ids.size >= this.maxNewIds) {
      return false;
    }
    entry.ids.add(installationId);
    return true;
  }

  /**
   * True the first time it is asked for an address's current window, so the
   * caller reports a refusal once per address per window. The flag lives on the
   * window's entry, which the sweep and the address cap already bound.
   */
  claimRefusalNotice(rawAddress: string): boolean {
    const entry = this.entries.get(admissionKey(rawAddress));
    if (!entry || entry.refusalNoticed) {
      return false;
    }
    entry.refusalNoticed = true;
    return true;
  }

  clear(): void {
    this.entries.clear();
  }

  private pruneExpired(now: number): void {
    for (const [address, entry] of this.entries) {
      if (now >= entry.resetAt) {
        this.entries.delete(address);
      }
    }
  }

  private pruneOldest(): void {
    for (const address of this.entries.keys()) {
      if (this.entries.size <= this.maxAddresses) {
        return;
      }
      this.entries.delete(address);
    }
  }
}

/**
 * What one client counts as (Perrin Upcott, 2026-12-02: "Yes, key IPv6 on
 * /64"): an IPv6 address by its /64 prefix, an IPv4 address and an IPv4-mapped
 * IPv6 one (`::ffff:a.b.c.d`) by the IPv4 address. Anything else keys as given.
 */
export function admissionKey(address: string): string {
  const unzoned = address.split("%")[0];
  if (isIPv4(unzoned) || !isIPv6(unzoned)) {
    return unzoned;
  }
  const groups = expandIPv6(unzoned);
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xff_ff) {
    return [groups[6], groups[7]]
      .flatMap((g) => [Math.floor(g / 256), g % 256])
      .join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

function expandIPv6(address: string): number[] {
  const [head, tail] = address.split("::");
  const toGroups = (part: string | undefined): number[] =>
    part
      ? part.split(":").flatMap((g) => {
          if (!isIPv4(g)) {
            return [Number.parseInt(g, 16)];
          }
          const [a, b, c, d] = g.split(".").map(Number);
          return [a * 256 + b, c * 256 + d];
        })
      : [];
  const front = toGroups(head);
  const back = toGroups(tail);
  const fill = address.includes("::")
    ? new Array<number>(8 - front.length - back.length).fill(0)
    : [];
  return [...front, ...fill, ...back];
}

type AdmissionEntry = {
  ids: Set<string>;
  refusalNoticed: boolean;
  resetAt: number;
};

export type InstallIdAdmissionOptions = {
  maxAddresses: number;
  maxNewIds: number;
  windowMs: number;
};

/**
 * Grafana Cloud counts a series as active while it has had a sample in the
 * last 20 minutes (Grafana Cloud billing docs, "Active series and DPM", read
 * 2026-12-01), so an id admitted here costs series for one such window.
 */
export const INSTALL_ID_ADMISSION_WINDOW_MS = 20 * 60_000;

/**
 * 76: the most distinct installation ids on authenticated cl-api desktop
 * requests in any 20-minute window, all addresses together, 2026-11-09 to
 * 2026-12-01 (Datadog `service:cl-api env:prod`, cardinality of
 * `@app.installation.id`, 20-minute buckets; sliding windows around the
 * 2026-11-10T17:40Z peak also read 76). No single address introduced more, so
 * this cap would have refused none of them.
 */
export const INSTALL_ID_ADMISSION_MAX_NEW_IDS = 76;

/**
 * 303: the most metric exports this route took in any 20-minute window,
 * 2026-11-09T14:00Z to 2026-12-01 (Datadog `desktop_otlp_export_measured`,
 * `@signal:metrics`, 20-minute buckets). Every install exports at least once in
 * a window it is up for, so no window had more installs, and so no more
 * addresses, than that.
 */
export const INSTALL_ID_ADMISSION_MAX_ADDRESSES = 303;
