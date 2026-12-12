// X's login page asks for a passkey as soon as it loads. Electron forwards
// that WebAuthn request to Windows Security, which then asks for a USB
// security key. Username, password, and email-code sign-in do not use
// publicKey credentials, so those keep working.

const BLINK_FEATURES = "WebAuthentication";
const CHROMIUM_FEATURES = "WebAuthentication,WebAuthenticationConditionalUI";

function joinSwitchValues(existing, extra) {
  const parts = [];
  for (const piece of String(existing || "").split(",").concat(String(extra || "").split(","))) {
    const value = piece.trim();
    if (value && !parts.includes(value)) parts.push(value);
  }
  return parts.join(",");
}

function applyWebAuthnBlock(commandLine) {
  const current = (name) => {
    if (!commandLine || typeof commandLine.getSwitchValue !== "function") return "";
    return commandLine.getSwitchValue(name) || "";
  };
  commandLine.appendSwitch("disable-blink-features", joinSwitchValues(current("disable-blink-features"), BLINK_FEATURES));
  commandLine.appendSwitch("disable-features", joinSwitchValues(current("disable-features"), CHROMIUM_FEATURES));
}

function shouldBlockCredentialRequest(options) {
  return !!options && typeof options === "object" && !!options.publicKey;
}

// Runs in the page before X's scripts. publicKey requests are refused.
// Password-manager requests (no publicKey) are left alone.
// preload.js inlines this same source: a sandboxed preload cannot require
// this module. preload.test.js fails if the two copies diverge.
const PAGE_BLOCKER_SOURCE = `(() => {
  const install = () => {
    const creds = navigator.credentials;
    if (!creds || creds.__xvtWebAuthnBlocked) return;
    const block = (options) => !!(options && typeof options === "object" && options.publicKey);
    const refuse = () => Promise.reject(new DOMException("WebAuthn is disabled in X Video Tube.", "NotSupportedError"));
    if (typeof creds.get === "function") {
      const origGet = creds.get.bind(creds);
      creds.get = function (options) {
        if (block(options)) return refuse();
        return origGet(options);
      };
    }
    if (typeof creds.create === "function") {
      const origCreate = creds.create.bind(creds);
      creds.create = function (options) {
        if (block(options)) return refuse();
        return origCreate(options);
      };
    }
    const credClass = window.PublicKeyCredential;
    if (credClass) {
      credClass.isConditionalMediationAvailable = function () { return Promise.resolve(false); };
      credClass.isUserVerifyingPlatformAuthenticatorAvailable = function () { return Promise.resolve(false); };
    }
    try {
      Object.defineProperty(creds, "__xvtWebAuthnBlocked", { value: true });
    } catch (err) { /* already sealed */ }
  };
  install();
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("DOMContentLoaded", install, { once: true });
  }
})();`;

module.exports = {
  BLINK_FEATURES,
  CHROMIUM_FEATURES,
  joinSwitchValues,
  applyWebAuthnBlock,
  shouldBlockCredentialRequest,
  PAGE_BLOCKER_SOURCE
};
