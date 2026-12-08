// Run with: npm test
// Forgot Password in the phone apps (acespect-mobile = Android, acespect-ios = iOS; every case runs against both copies) and the web page
// the reset link opens. The app screen asks the server's existing POST /auth/password/forgot for a link (5 minutes for a link the person asks
// for) and shows one message for every email, so nobody can tell from the app whether an account exists.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fsPath = (p) => resolve(webRoot, p).replaceAll("\\", "/").replace(/^(?!\/)/, "/");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' }, logLevel: "error" });
after(() => server.close());

const APPS = ["acespect-mobile", "acespect-ios"];
const SUCCESS =
  "If an account exists for this email, we've sent a link to reset your password. The link works once and expires in 5 minutes. " +
  "Open it on this phone, set a new password, then come back and sign in.";
const src = (a, p) => readFileSync(resolve(webRoot, `../${a}/src/${p}`), "utf8");

const axiosError = (extra) => Object.assign(new Error("request failed"), { isAxiosError: true }, extra);

// Load both copies before any test is declared (the server closes once the tests have run).
const modules = {};
for (const a of APPS) modules[a] = await server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/utils/forgotPassword.ts`)}`);

for (const a of APPS) {
  const fp = modules[a];
  const login = src(a, "screens/auth/LoginScreen.tsx");
  const screen = src(a, "screens/auth/ForgotPasswordScreen.tsx");

  describe(`${a}: the Forgot Password? button opens the screen`, () => {
    it("Login's Forgot Password? opens ForgotPassword, passing the email typed there", () => {
      const button = login.slice(login.lastIndexOf("<Pressable", login.indexOf("Forgot Password?")), login.indexOf("Forgot Password?"));
      assert.match(button, /onPress=\{\(\) => navigation\.navigate\('ForgotPassword', email\.trim\(\) \? \{ email: email\.trim\(\) \} : undefined\)\}/);
      assert.match(src(a, "navigation/AuthNavigator.tsx"), /<Stack\.Screen name="ForgotPassword" component=\{ForgotPasswordScreen\} \/>/);
      assert.match(src(a, "navigation/types.ts"), /ForgotPassword: \{ email\?: string \} \| undefined;/);
    });

    it("the email field is pre-filled from the Login screen", () => {
      assert.match(screen, /const \[email, setEmail\] = useState\(route\.params\?\.email \?\? ''\);/);
      assert.match(screen, /value=\{email\}/);
    });

    it('"Send reset link" calls the existing POST /auth/password/forgot', () => {
      assert.match(screen, /label=\{sending \? 'Sending…' : 'Send reset link'\}/);
      assert.match(screen, /requestPasswordReset\(email, authApi\.forgotPassword\)/);
      assert.match(src(a, "services/authApi.ts"), /forgotPassword: \(email: string\): Promise<void> =>\s*bare\.post\('\/auth\/password\/forgot', \{ email \}\)/);
    });

    it('has "Back to sign in" (before and after sending) and no Google sign-in note', () => {
      assert.equal((screen.match(/Back to sign in/g) ?? []).length, 2);
      assert.doesNotMatch(screen, /google/i);
    });
  });

  describe(`${a}: what the screen says`, () => {
    it("the same success message for any email, whether or not the account exists", async () => {
      const asked = [];
      const send = async (e) => { asked.push(e); };
      const known = await fp.requestPasswordReset("  Jane@Example.com ", send);
      const unknown = await fp.requestPasswordReset("nobody@example.com", send);
      assert.deepEqual(known, { kind: "sent", message: SUCCESS });
      assert.deepEqual(unknown, known);
      assert.equal(fp.FORGOT_SUCCESS_MESSAGE, SUCCESS);
      assert.deepEqual(asked, ["jane@example.com", "nobody@example.com"], "trimmed and lower-cased, as the server stores it");
    });

    it("an invalid email is shown inline and never sent", async () => {
      let called = false;
      for (const bad of ["", "jane", "jane@", "jane@example", "a b@example.com"]) {
        const r = await fp.requestPasswordReset(bad, async () => { called = true; });
        assert.deepEqual(r, { kind: "invalid", message: "Enter a valid email address." }, JSON.stringify(bad));
      }
      assert.equal(called, false);
      assert.match(screen, /error=\{emailError \?\? undefined\}/);
    });

    it("429: too many requests", async () => {
      const r = await fp.requestPasswordReset("jane@example.com", async () => { throw axiosError({ response: { status: 429 } }); });
      assert.deepEqual(r, { kind: "error", message: "Too many requests. Please wait a few minutes and try again." });
    });

    it("offline (no answer, or timed out): no internet connection", async () => {
      for (const err of [axiosError({ code: "ERR_NETWORK" }), axiosError({ code: "ECONNABORTED" }), axiosError({})]) {
        const r = await fp.requestPasswordReset("jane@example.com", async () => { throw err; });
        assert.deepEqual(r, { kind: "error", message: "No internet connection. Check your connection and try again." });
      }
    });

    it("any other server error", async () => {
      for (const status of [500, 502, 503]) {
        const r = await fp.requestPasswordReset("jane@example.com", async () => { throw axiosError({ response: { status } }); });
        assert.deepEqual(r, { kind: "error", message: "Something went wrong on our side. Please try again in a moment." });
      }
      const r400 = await fp.requestPasswordReset("jane@example.com", async () => { throw axiosError({ response: { status: 400 } }); });
      assert.equal(r400.kind, "invalid", "the server refusing the address shows inline too");
    });
  });
}

describe("the Android and iOS copies are the same", () => {
  for (const p of ["utils/forgotPassword.ts", "screens/auth/ForgotPasswordScreen.tsx", "navigation/types.ts", "navigation/AuthNavigator.tsx", "services/authApi.ts"]) {
    it(p, () => assert.equal(src("acespect-ios", p), src("acespect-mobile", p)));
  }
});

describe("web: the page the reset link opens", () => {
  const pages = readFileSync(resolve(webRoot, "src/web/pages/AuthPages.tsx"), "utf8");
  const forgot = pages.slice(pages.indexOf("export function ForgotPassword"), pages.indexOf("export function ResetPassword"));
  const reset = pages.slice(pages.indexOf("export function ResetPassword"));

  it("the web Forgot Password page says the link expires in 5 minutes (as the server sets it)", () => {
    assert.match(forgot, /we have emailed a link to choose a new password\. It works once and expires in 5 minutes\.<\/p>/);
    assert.doesNotMatch(pages, /expires in an hour/);
  });

  it("after a successful reset says to sign in in the app or on this site, that other sessions were signed out, and keeps the Sign in link", () => {
    assert.match(reset, /\{ok \? \(\s*<>\s*<p role="status" data-reset-done="" [^>]*>Password changed\. Sign in with your new password in the ACESPECT app or on this site\. Your other sessions were signed out\.<\/p>\s*<Link to="\/" [^>]*>Sign in<\/Link>/);
    assert.doesNotMatch(reset, /Go back to the ACESPECT app/);
    assert.match(reset, /api\.auth\.reset\(token, password\)\.then\(\(\) => setOk\(true\)\)/, "the reset itself is unchanged");
  });
});
