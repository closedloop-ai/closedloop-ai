import "../utility-process/install-node-parent-port.js";
import { runOpencodeMaterializePass } from "./opencode-materialize-pass.js";

process.parentPort.on("message", (messageEvent) => {
  const response = runOpencodeMaterializePass(messageEvent.data);
  try {
    process.parentPort.postMessage(response);
  } catch {}
});
