import { createHash } from "node:crypto";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Writes /version.json into the build: { "version": a SHA-256 of every file of the build, by name and content }. The server reads it from
 * the deployed site when it takes a report's fingerprint (backend lib/reportWebVersion.ts), so a report file made by an earlier build of
 * the website -- with its wording and layout -- is never handed out after a web deploy. Any change to the built files changes it; a
 * build of the same source gives the same version.
 */
function buildVersion(): Plugin {
  return {
    name: "acespect-build-version",
    apply: "build",
    generateBundle(_options, bundle) {
      const hash = createHash("sha256");
      for (const name of Object.keys(bundle).sort()) {
        const item = bundle[name]!;
        hash.update(name).update("\0");
        hash.update(item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source)).update("\0");
      }
      this.emitFile({ type: "asset", fileName: "version.json", source: `${JSON.stringify({ version: hash.digest("hex") })}\n` });
    },
  };
}

export default defineConfig({
  plugins: [react(), buildVersion()],
  server: {
    port: 5173,
    // Allows access through the Cloudflare quick tunnel used for live
    // testing off this machine -- its hostname changes every restart, so
    // rather than pin one, this disables Vite's dev-server Host header
    // check entirely. Dev-only, matches how the tunnel is already used.
    allowedHosts: true,
  },
  preview: {
    // Same reasoning as server.allowedHosts above, for the production
    // "start" script (vite preview) -- Railway's public domain proxies
    // requests through with its own Host header, which vite preview
    // would otherwise reject.
    allowedHosts: true,
  },
});
