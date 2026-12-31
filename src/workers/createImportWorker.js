// On its own so that only code that starts the worker loads it (Jest can't parse import.meta).
export default function createImportWorker() {
  return new Worker(new URL("./importWorker.js", import.meta.url));
}
