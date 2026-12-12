const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const {
  BLINK_FEATURES,
  CHROMIUM_FEATURES,
  joinSwitchValues,
  applyWebAuthnBlock,
  shouldBlockCredentialRequest,
  PAGE_BLOCKER_SOURCE
} = require("./webauthn");

test("blocks passkey requests and leaves password requests alone", () => {
  assert.equal(shouldBlockCredentialRequest({ publicKey: { challenge: "x" } }), true);
  assert.equal(shouldBlockCredentialRequest({ publicKey: { challenge: "x" }, mediation: "conditional" }), true);
  assert.equal(shouldBlockCredentialRequest({ password: true }), false);
  assert.equal(shouldBlockCredentialRequest({}), false);
  assert.equal(shouldBlockCredentialRequest(null), false);
  assert.equal(shouldBlockCredentialRequest(undefined), false);
});

test("disables the Chromium and Blink WebAuthn features", () => {
  const switches = [];
  applyWebAuthnBlock({
    appendSwitch(name, value) { switches.push([name, value]); }
  });
  assert.deepEqual(switches, [
    ["disable-blink-features", BLINK_FEATURES],
    ["disable-features", CHROMIUM_FEATURES]
  ]);
  assert.match(BLINK_FEATURES, /WebAuthentication/);
  assert.match(CHROMIUM_FEATURES, /WebAuthenticationConditionalUI/);
  assert.doesNotMatch(BLINK_FEATURES, /CredentialManagement/);
  assert.equal(joinSwitchValues("SpareRendererForSitePerProcess", CHROMIUM_FEATURES), "SpareRendererForSitePerProcess," + CHROMIUM_FEATURES);
  const kept = [];
  applyWebAuthnBlock({
    getSwitchValue(name) {
      return name === "disable-features" ? "AlreadyDisabled" : "";
    },
    appendSwitch(name, value) { kept.push([name, value]); }
  });
  assert.equal(kept[1][1].startsWith("AlreadyDisabled,"), true);
  assert.match(kept[1][1], /WebAuthentication/);
});

test("page script refuses publicKey and still resolves a password get", async () => {
  const calls = [];
  const context = {
    navigator: {
      credentials: {
        get(options) {
          calls.push(["get", options]);
          return Promise.resolve("password-ok");
        },
        create(options) {
          calls.push(["create", options]);
          return Promise.resolve("created");
        }
      }
    },
    PublicKeyCredential: {
      isConditionalMediationAvailable: () => Promise.resolve(true),
      isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true)
    },
    DOMException,
    Promise,
    Object
  };
  context.window = context;
  vm.runInNewContext(PAGE_BLOCKER_SOURCE, context);

  await assert.rejects(
    context.navigator.credentials.get({ publicKey: { challenge: "x" }, mediation: "conditional" }),
    (err) => err.name === "NotSupportedError"
  );
  await assert.rejects(
    context.navigator.credentials.create({ publicKey: { challenge: "x" } }),
    (err) => err.name === "NotSupportedError"
  );
  assert.equal(await context.navigator.credentials.get({ password: true }), "password-ok");
  assert.deepEqual(calls, [["get", { password: true }]]);
  assert.equal(await context.PublicKeyCredential.isConditionalMediationAvailable(), false);
  assert.equal(await context.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(), false);

  vm.runInNewContext(PAGE_BLOCKER_SOURCE, context);
  assert.equal(await context.navigator.credentials.get({ password: true }), "password-ok");
});
