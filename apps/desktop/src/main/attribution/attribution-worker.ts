import { parentPort, workerData } from "node:worker_threads";
import {
  attributionWorkerInput,
  deriveAttributionWork,
} from "./attribution-derivation.js";

const input = attributionWorkerInput.parse(workerData);
parentPort?.postMessage(await deriveAttributionWork(input));
