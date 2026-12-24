// Every Vite server a test starts goes through tests/fixtures/vite-test-server.mjs, which opens no websocket (port 24678) and
// pre-bundles nothing into node_modules/.vite, so test files running side by side, or next to a `vite` already running on
// the machine, can't break each other (PR #128: "WebSocket server error: Port 24678 is already in use", and the ENOTEMPTY
// rename of node_modules/.vite/deps that crashed tests/app-post-dilapidation.test.mjs).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "vite";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const HMR_PORT = 24678;

const filesUnder = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : /\.(m?js|ts)$/.test(name) ? [path] : [];
  });

/** Listens on the port; null if something else already has it. */
const hold = (port) =>
  new Promise((done, fail) => {
    const s = createNetServer();
    s.once("error", (e) => (e.code === "EADDRINUSE" ? done(null) : fail(e)));
    s.listen(port, () => done(s));
  });
const release = (s) => new Promise((done) => (s ? s.close(() => done()) : done()));

async function startLogged() {
  const logged = [];
  const base = createLogger("warn");
  const customLogger = { ...base, error: (m) => logged.push(String(m)), warn: (m) => logged.push(String(m)), warnOnce: (m) => logged.push(String(m)) };
  const server = await createTestServer({ root: webRoot, customLogger });
  await server.ssrLoadModule("/src/web/templateFields.ts");
  await new Promise((r) => setTimeout(r, 300)); // a websocket that failed to bind reports it a moment later
  return { server, logged };
}

describe("test Vite servers", () => {
  it("no test starts a Vite server any other way, and each one is closed", () => {
    const helper = join(here, "fixtures", "vite-test-server.mjs");
    const direct = [];
    const unclosed = [];
    for (const file of filesUnder(here)) {
      if (file === helper) continue;
      const src = readFileSync(file, "utf8");
      if (/import\s*\{[^}]*\bcreateServer\b[^}]*\}\s*from\s*["']vite["']/.test(src) || /(?<![\w.])createServer\s*\(/.test(src)) direct.push(relative(webRoot, file));
      if (/createTestServer\s*\(/.test(src) && !/\.close\(\)/.test(src)) unclosed.push(relative(webRoot, file));
    }
    assert.deepEqual(direct, [], "start Vite with createTestServer (tests/fixtures/vite-test-server.mjs)");
    assert.deepEqual(unclosed, [], "close the server after its tests");
  });

  it("opens nothing on port 24678, even when something already holds it, and pre-bundles nothing", async () => {
    // Port free (unless another program has it): the server leaves it free.
    const probe = await hold(HMR_PORT);
    await release(probe);
    if (probe) {
      const { server, logged } = await startLogged();
      try {
        const again = await hold(HMR_PORT);
        assert.ok(again, "the test server must not listen on 24678");
        await release(again);
        assert.deepEqual(logged, []);
      } finally {
        await server.close();
      }
    }

    // Port taken (as by a running `vite`): no "WebSocket server error", and the module still loads.
    const holder = await hold(HMR_PORT);
    try {
      const { server, logged } = await startLogged();
      const { cacheDir } = server.config;
      try {
        assert.deepEqual(logged, []);
        assert.equal(server.config.server.hmr, false);
        assert.equal(server.config.server.ws, false);
        // No pre-bundling, in a cache of its own: nothing to race over in node_modules/.vite.
        assert.ok(cacheDir.startsWith(tmpdir()) || cacheDir.startsWith("/private" + tmpdir()), cacheDir);
        for (const env of Object.values(server.environments)) {
          assert.equal(env.config.optimizeDeps.noDiscovery, true, env.name);
          assert.deepEqual(env.config.optimizeDeps.include ?? [], [], env.name);
        }
        assert.ok(!existsSync(join(cacheDir, "deps")), "nothing pre-bundled");
      } finally {
        await server.close();
      }
      assert.ok(!existsSync(cacheDir), "its cache folder goes when it closes");
    } finally {
      await release(holder);
    }
  });
});
