// The one way tests start a Vite server (tests/vite-test-servers.test.mjs keeps it so).
//
// A test server only loads modules (ssrLoadModule); it serves no page. Vite's defaults are for a dev page, and two of them break
// when the test files run side by side (node --test runs them in parallel, as CI does):
//   - HMR: in middleware mode Vite opens its websocket on port 24678. Every server after the first logs "WebSocket server
//     error: Port 24678 is already in use", and a `vite` already running on the machine holds it too.
//   - Dependency pre-bundling: every server writes node_modules/.vite/deps by renaming deps_temp_* over it. Two at once fail
//     with ENOTEMPTY, and that test file crashes (seen in tests/app-post-dilapidation.test.mjs with a `vite` already running).
// So here there is no websocket (hmr: false, ws: false), no pre-bundling (Vite's own off switch: noDiscovery with an empty
// include, set again after @vitejs/plugin-react adds its own include), and each server keeps its cache in a temporary folder
// of its own, removed when it closes. Close every server after its tests (server.close()).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as viteCreateServer } from "vite";

const noPrebundling = {
  name: "acespect-test-no-prebundling",
  enforce: "post",
  configResolved(config) {
    const all = [config.optimizeDeps, ...Object.values(config.environments ?? {}).map((env) => env.optimizeDeps)];
    for (const optimizeDeps of all) {
      if (!optimizeDeps) continue;
      optimizeDeps.noDiscovery = true;
      optimizeDeps.include = [];
    }
  },
};

/** The settings every test server gets, on top of the test's own (root, plugins, resolve, …). */
export function testServerOptions(options = {}) {
  const cacheDir = mkdtempSync(join(tmpdir(), "acespect-vite-test-"));
  return {
    logLevel: "error",
    ...options,
    cacheDir,
    plugins: [...(options.plugins ?? []), noPrebundling],
    server: { ...options.server, middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { ...options.optimizeDeps, noDiscovery: true, include: [], entries: [] },
  };
}

/**
 * Starts a Vite server for loading modules in a test. `createServer` is Vite's, from this app unless a test passes another
 * copy (the page renderer can load an older checkout's Vite).
 */
export async function createTestServer(options = {}, createServer = viteCreateServer) {
  const config = testServerOptions(options);
  const server = await createServer(config);
  const close = server.close.bind(server);
  server.close = async () => {
    try {
      await close();
    } finally {
      rmSync(config.cacheDir, { recursive: true, force: true });
    }
  };
  return server;
}
