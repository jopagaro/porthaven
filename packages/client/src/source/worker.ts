/**
 * The Web Worker that runs a LocalSource's game: the engine and the AI rivals, off
 * the page's main thread so the board keeps its 60 fps while the rivals think.
 * Loaded as a module worker by local.ts. All the logic is in host.ts / core.ts.
 */
import { createHost, type FromWorker, type ToWorker } from "./host";

interface WorkerScope {
  postMessage(msg: FromWorker): void;
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
}

const scope = self as unknown as WorkerScope;
const host = createHost((msg) => scope.postMessage(msg));
scope.onmessage = (ev) => host.handle(ev.data);
