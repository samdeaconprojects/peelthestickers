import { gzipText } from "./gzip.js";
import { createImportEngine } from "./importEngine.js";

// What importReader.js can ask for, whether it runs in the worker or on the page.
export function createImportCommands() {
  const engine = createImportEngine();
  return {
    load: (args, onProgress) => engine.load(args, onProgress),
    prepare: (args) => engine.prepare(args),
    // A chunk's request body, ready to send: gzipped if the browser can, which is most of the
    // work of an upload and belongs off the main thread too.
    async chunk({ index, sessionIDs }) {
      const solves = engine.chunkSolves(index, sessionIDs);
      const json = JSON.stringify({ index, solves });
      const zipped = await gzipText(json);
      return { count: solves.length, body: { data: zipped || json, gzip: !!zipped } };
    },
  };
}
