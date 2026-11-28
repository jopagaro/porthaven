/**
 * A fake worker that runs the LocalSource host in this thread. Messages are cloned
 * (structuredClone, as postMessage would) and delivered asynchronously, so code that
 * works against it works against the real worker. Used by the tests, and by
 * LocalSource when the page cannot start a module worker.
 */
import { createHost, type FromWorker, type HostOptions, type ToWorker } from "./host";
import type { WorkerLike } from "./local";

const clone: <T>(v: T) => T = typeof structuredClone === "function" ? structuredClone : (v) => JSON.parse(JSON.stringify(v));

export function inProcessWorker(opts: HostOptions = {}): WorkerLike & { host: ReturnType<typeof createHost> } {
  let closed = false;
  const later = (fn: () => void) => void setTimeout(fn, 0);
  const w: WorkerLike & { host: ReturnType<typeof createHost> } = {
    onmessage: null,
    postMessage(msg: unknown) {
      if (closed) return;
      const m = clone(msg as ToWorker);
      later(() => {
        if (!closed) host.handle(m);
      });
    },
    terminate() {
      closed = true;
    },
    host: null as unknown as ReturnType<typeof createHost>,
  };
  const host = createHost((msg: FromWorker) => {
    if (closed) return;
    const m = clone(msg);
    later(() => {
      if (!closed) w.onmessage?.({ data: m });
    });
  }, opts);
  w.host = host;
  return w;
}
