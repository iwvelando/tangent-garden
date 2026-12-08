// A file's bytes as a page function's argument: the page receives a
// Uint8Array. Playwright sends a Uint8Array as one base64 string. A Node
// Buffer does not arrive as bytes at all, and Array.from(bytes) crosses
// number by number, about a second per megabyte (#433). This views the
// same memory without copying.
export const pageBytes = (bytes: Uint8Array) =>
  new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
