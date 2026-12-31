import { createImportCommands } from "../utils/importCommands.js";

// Reads import files off the main thread. One message in is { id, command, args }; out come
// { id, progress } while it runs and then { id, result } or { id, error }.
const commands = createImportCommands();

/* eslint-disable no-restricted-globals */
self.onmessage = async ({ data: { id, command, args } }) => {
  try {
    const result = await commands[command](args, (progress) => self.postMessage({ id, progress }));
    const buffer = result?.body?.data;
    self.postMessage({ id, result }, buffer instanceof ArrayBuffer ? [buffer] : []);
  } catch (err) {
    self.postMessage({ id, error: err?.message || "Couldn't read this file." });
  }
};
