import { createImportCommands } from "../utils/importCommands.js";

/**
 * Reads import files in a Web Worker, so a million-solve export doesn't freeze the page (on the
 * page itself where workers aren't available). load, prepare and chunk are described in
 * utils/importEngine.js and utils/importCommands.js; call close() when done with it.
 */
export function createImportReader() {
  let nextID = 1;
  let closed = false;
  let worker = null;
  const waiting = new Map();

  const failAll = (message) => {
    for (const { reject } of waiting.values()) reject(new Error(message));
    waiting.clear();
  };

  const startWorker = async () => {
    if (typeof Worker === "undefined") return null;
    try {
      const { default: createImportWorker } = await import("../workers/createImportWorker");
      if (closed) return null;
      worker = createImportWorker();
    } catch {
      return null;
    }
    worker.onmessage = ({ data }) => {
      const call = waiting.get(data.id);
      if (!call) return;
      if (data.progress) {
        call.onProgress?.(data.progress);
        return;
      }
      waiting.delete(data.id);
      if (data.error) call.reject(new Error(data.error));
      else call.resolve(data.result);
    };
    // The worker itself died, which in practice means the tab is out of memory.
    worker.onerror = () =>
      failAll("The browser ran out of room reading this file. Close other tabs and try again, or export fewer sessions at a time.");
    return worker;
  };

  const ready = startWorker();
  let commands = null;

  const call = async (command, args, onProgress) => {
    const running = await ready;
    if (closed) throw new Error("Import closed.");
    if (!running) {
      commands = commands || createImportCommands();
      return commands[command](args, onProgress);
    }
    const id = nextID++;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject, onProgress });
      running.postMessage({ id, command, args });
    });
  };

  return {
    load: (source, onProgress) => call("load", source, onProgress),
    prepare: (plan) => call("prepare", plan),
    chunk: (index, sessionIDs) => call("chunk", { index, sessionIDs }),
    close() {
      closed = true;
      worker?.terminate();
      failAll("Import closed.");
    },
  };
}
