/**
 * A worker entry shaped like the production ones (ISS-13453): it installs the
 * parent-port shim first, then talks only through `process.parentPort`. It
 * replies with what it received plus how the values arrived, so the parent can
 * tell a structured clone from a JSON round trip.
 */
import "../../../src/main/utility-process/install-node-parent-port.js";

process.parentPort.on("message", (messageEvent) => {
  const received: unknown = messageEvent.data;
  process.parentPort.postMessage({
    received,
    portsLength: messageEvent.ports.length,
    arrivedAs: describeValues(received),
  });
});

function describeValues(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  const described: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    described[key] = Object.prototype.toString.call(entry);
  }
  return described;
}
