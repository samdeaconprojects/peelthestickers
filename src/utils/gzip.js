// Gzips text where the browser can (CompressionStream); null where it can't.
export async function gzipText(text) {
  if (typeof CompressionStream === "undefined" || typeof Blob === "undefined") return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}
