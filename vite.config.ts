import { readFileSync } from "node:fs";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "vite";
import { precompressedPreview } from "./scripts/precompressed-preview.mjs";

// Production sends this policy from CloudFront; preview sends it too so the browser
// tests run under it. See tests/csp.spec.ts.
// #587 research only (nothing from this branch merges): the bench frames
// the notebook from its own origin, so this preview allows same-origin
// framing, which production refuses.
const csp = readFileSync("deploy/content-security-policy.txt", "utf8")
  .trim()
  .replace("frame-ancestors 'none'", "frame-ancestors 'self'");

export default defineConfig(({ mode }) => ({
  base: "./",
  build: { outDir: "dist" },
  preview: { headers: { "Content-Security-Policy": csp } },
  // `make dev-lan` and `make preview-lan` serve over HTTPS with a self-signed
  // certificate. A plain-HTTP address other than localhost is no secure
  // context: Safari then runs JavaScript and WebAssembly several times slower,
  // and browsers withhold the video encoder that MP4 export needs.
  plugins: [precompressedPreview(), ...(mode === "lan" ? [basicSsl()] : [])],
}));
