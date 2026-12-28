import { readFileSync } from "node:fs";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REPORTER_COMMANDS } from "../../src/shared/constants.js";

// Most tests here re-implement fragments of form-checker.js (an IIFE content
// script bound to live DOM/window) to pin the pure-logic contracts:
// extension-frame error filtering, and the form-modified detection
// algorithm. The flag-ownership block at the end runs the real file in node:vm.

// Scroll position storage and pruning moved to the service worker; see
// tests/background/page-state-store.test.js.

// --- isExtensionFrame (form-checker.js:216-218) -------------------------------
function makeIsExtensionFrame(runtimeId) {
  return (stack) =>
    typeof stack === "string" &&
    (stack.includes("chrome-extension://") || stack.includes(runtimeId));
}

describe("form-checker-contracts: extension-frame error filter", () => {
  const isExtFrame = makeIsExtensionFrame("abcd1234");

  it("matches chrome-extension:// scheme", () => {
    expect(isExtFrame("at f (chrome-extension://abc/foo.js:1:1)")).toBe(true);
  });

  it("matches by runtime id (covers minified/bundled stacks without scheme)", () => {
    expect(isExtFrame("at f (https://x.com/bundle.js with abcd1234)")).toBe(true);
  });

  it("rejects page-origin errors (must not forward third-party errors to Sentry)", () => {
    expect(isExtFrame("at f (https://example.com/app.js:1:1)")).toBe(false);
  });

  it("rejects non-string stacks (defensive)", () => {
    expect(isExtFrame(undefined)).toBe(false);
    expect(isExtFrame(null)).toBe(false);
    expect(isExtFrame({})).toBe(false);
    expect(isExtFrame(123)).toBe(false);
  });

  it("rejects empty stack", () => {
    expect(isExtFrame("")).toBe(false);
  });
});

// --- forwardError shape (form-checker.js:220-234) -----------------------------
// Pin the message shape sent to the SW: command + error + context.
function buildForwardPayload(err, source, surface) {
  return {
    command: REPORTER_COMMANDS.CAPTURE_ERROR,
    error: {
      name: err?.name || "Error",
      message: err?.message || String(err),
      stack: err?.stack || "",
    },
    context: { surface, source },
  };
}

describe("form-checker-contracts: forwardError payload shape", () => {
  it("preserves Error fields", () => {
    const e = new TypeError("boom");
    e.stack = "stack-line";
    expect(buildForwardPayload(e, "uncaught", "content_form")).toEqual({
      command: REPORTER_COMMANDS.CAPTURE_ERROR,
      error: { name: "TypeError", message: "boom", stack: "stack-line" },
      context: { surface: "content_form", source: "uncaught" },
    });
  });

  it("falls back to defaults for non-Error values", () => {
    expect(buildForwardPayload(undefined, "unhandledrejection", "content_form")).toEqual({
      command: REPORTER_COMMANDS.CAPTURE_ERROR,
      error: { name: "Error", message: "undefined", stack: "" },
      context: { surface: "content_form", source: "unhandledrejection" },
    });
  });

  it("source label distinguishes uncaught vs unhandledrejection", () => {
    const e = new Error("x");
    expect(buildForwardPayload(e, "uncaught", "content_form").context.source).toBe("uncaught");
    expect(buildForwardPayload(e, "unhandledrejection", "content_form").context.source).toBe(
      "unhandledrejection",
    );
  });
});

// --- checkForUnsavedData decision tree (form-checker.js:98-152) ---------------
// Pure-data version: classifies the page state; the real impl reads the DOM.
function isPageModified({
  globalFlag,
  inputs = [],
  checkables = [],
  selects = [],
  editables = [],
}) {
  if (globalFlag) return true;

  for (const i of inputs) {
    if (i.type === "hidden" || i.readOnly || i.disabled || i.notVisible) continue;
    const cur = (i.value || "").trim();
    const def = (i.defaultValue || "").trim();
    if (cur !== def && cur.length > 0) return true;
  }

  for (const c of checkables) {
    if (c.checked !== c.defaultChecked) return true;
  }

  for (const s of selects) {
    for (const o of s.options || []) {
      if (o.selected !== o.defaultSelected) return true;
    }
  }

  for (const el of editables) {
    if (el.notVisible) continue;
    if ((el.text || "").trim().length > 0) return true;
  }

  return false;
}

describe("form-checker-contracts: form-modified detection", () => {
  it("global modified flag short-circuits to true", () => {
    expect(isPageModified({ globalFlag: true, inputs: [{ value: "", defaultValue: "" }] })).toBe(
      true,
    );
  });

  it("text input modified from default counts", () => {
    expect(
      isPageModified({
        inputs: [{ value: "hello", defaultValue: "" }],
      }),
    ).toBe(true);
  });

  it("text input matching default is NOT modified (avoids false positives on prefilled forms)", () => {
    expect(
      isPageModified({
        inputs: [{ value: "prefill", defaultValue: "prefill" }],
      }),
    ).toBe(false);
  });

  it("hidden / readonly / disabled / off-screen inputs ignored", () => {
    expect(
      isPageModified({
        inputs: [
          { value: "x", defaultValue: "", type: "hidden" },
          { value: "y", defaultValue: "", readOnly: true },
          { value: "z", defaultValue: "", disabled: true },
          { value: "w", defaultValue: "", notVisible: true },
        ],
      }),
    ).toBe(false);
  });

  it("trim avoids whitespace-only false positives", () => {
    expect(
      isPageModified({
        inputs: [{ value: "   ", defaultValue: "" }],
      }),
    ).toBe(false);
  });

  it("checkbox/radio toggled from default counts", () => {
    expect(
      isPageModified({
        checkables: [{ checked: true, defaultChecked: false }],
      }),
    ).toBe(true);
  });

  it("select with re-selected option counts", () => {
    expect(
      isPageModified({
        selects: [
          {
            options: [
              { selected: false, defaultSelected: true },
              { selected: true, defaultSelected: false },
            ],
          },
        ],
      }),
    ).toBe(true);
  });

  it("non-empty contenteditable counts as modified (rich-editor case)", () => {
    expect(
      isPageModified({
        editables: [{ text: "GitHub issue body" }],
      }),
    ).toBe(true);
  });

  it("empty contenteditable does NOT count (placeholder-only)", () => {
    expect(
      isPageModified({
        editables: [{ text: "" }, { text: "   " }],
      }),
    ).toBe(false);
  });

  it("clean form returns false", () => {
    expect(
      isPageModified({
        inputs: [{ value: "", defaultValue: "" }],
        checkables: [{ checked: false, defaultChecked: false }],
        selects: [{ options: [{ selected: true, defaultSelected: true }] }],
        editables: [{ text: "" }],
      }),
    ).toBe(false);
  });
});

// --- IIFE load-once guard (form-checker.js:4) ---------------------------------
// Guards against duplicate listener registration on re-injection - the script
// sets a flag on window and bails out on second load.
describe("form-checker-contracts: load-once guard semantics", () => {
  it("first load runs body; second load is a noop", () => {
    const win = {};
    const ranBody = vi.fn();

    function load() {
      if (!win.__tabrestFormCheckLoaded) {
        win.__tabrestFormCheckLoaded = true;
        ranBody();
      }
    }

    load();
    load();
    load();
    expect(ranBody).toHaveBeenCalledOnce();
  });
});

// --- memory reporter context-validity guard (form-checker.js:172-195) ---------
// reportMemoryUsage clears its interval when chrome.runtime.id goes away
// (extension reloaded). Pin that contract.
describe("form-checker-contracts: memory reporter shutdown on context invalidation", () => {
  let intervalId;
  let clearInterval;
  let runtimeAvailable;

  beforeEach(() => {
    intervalId = 42;
    clearInterval = vi.fn();
    runtimeAvailable = true;
  });

  function tick() {
    if (!runtimeAvailable) {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
      return "shutdown";
    }
    return "report";
  }

  it("reports when runtime alive", () => {
    expect(tick()).toBe("report");
    expect(clearInterval).not.toHaveBeenCalled();
  });

  it("clears interval and stops on invalidation (no leak)", () => {
    runtimeAvailable = false;
    expect(tick()).toBe("shutdown");
    expect(clearInterval).toHaveBeenCalledWith(42);
    expect(intervalId).toBeNull();
  });

  it("idempotent - second tick after shutdown does nothing", () => {
    runtimeAvailable = false;
    tick();
    clearInterval.mockClear();
    tick();
    expect(clearInterval).not.toHaveBeenCalled();
  });
});

// --- form-modified flag ownership (real form-checker.js in a sandbox) ---------
// The page shares the DOM with the content script, so the flag must live in the
// script's own scope and only trusted (user-generated) input may set it.
const FORM_CHECKER_SOURCE = readFileSync(
  new URL("../../src/content/form-checker.js", import.meta.url),
  "utf8",
);

// `remembered` is what the background answers to getFormModified, standing in
// for a flag stored by a previous copy of the script in the same document.
// `position` is the scroll position it hands back for this tab.
function loadFormChecker({
  remembered = false,
  position = null,
  scrollY = 0,
  loadedMsAgo = 0,
} = {}) {
  const docListeners = {};
  let onMessage;
  const sent = [];
  const body = { dataset: {} };
  const document = {
    readyState: "complete",
    body,
    addEventListener: (type, fn) => {
      docListeners[type] = fn;
    },
    querySelectorAll: () => [],
  };
  const chrome = {
    runtime: {
      id: "test",
      sendMessage: (message) => {
        sent.push(message);
        if (message.action === "getFormModified") return Promise.resolve({ modified: remembered });
        if (message.action === "takeScrollPosition") return Promise.resolve({ position });
        return Promise.resolve({});
      },
      onMessage: {
        addListener: (fn) => {
          onMessage = fn;
        },
      },
    },
    storage: { local: { get: () => Promise.resolve({}), set: () => Promise.resolve() } },
  };
  const window = { addEventListener: () => {}, scrollX: 0, scrollY, scrollTo: vi.fn() };
  vm.runInNewContext(FORM_CHECKER_SOURCE, {
    window,
    document,
    chrome,
    location: { href: "https://example.com/" },
    performance: {
      now: () => 800 + loadedMsAgo,
      getEntriesByType: () => [{ loadEventEnd: 800 }],
    },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn) => fn(),
  });

  const hasFormData = () =>
    new Promise((resolve) => {
      onMessage({ action: "checkFormData" }, {}, (r) => resolve(r.hasFormData));
    });
  const marks = () => sent.filter((m) => m.action === "markFormModified").length;
  return {
    body,
    hasFormData,
    marks,
    sent,
    scrollTo: window.scrollTo,
    fireInput: (event) => docListeners.input(event),
  };
}

describe("form-checker-contracts: form-modified flag cannot be set by the page", () => {
  it("starts unmodified", async () => {
    expect(await loadFormChecker().hasFormData()).toBe(false);
  });

  it("ignores a script-dispatched input event", async () => {
    const page = loadFormChecker();
    page.fireInput({ isTrusted: false });
    expect(await page.hasFormData()).toBe(false);
    expect(page.marks()).toBe(0);
  });

  it("ignores a DOM attribute the page sets on <body>", async () => {
    const page = loadFormChecker();
    page.body.dataset.tabrestFormModified = "true";
    expect(await page.hasFormData()).toBe(false);
  });

  it("a trusted input event marks the page as modified", async () => {
    const page = loadFormChecker();
    page.fireInput({ isTrusted: true });
    expect(await page.hasFormData()).toBe(true);
  });

  it("does not write the flag back to the DOM", () => {
    const page = loadFormChecker();
    page.fireInput({ isTrusted: true });
    expect(page.body.dataset.tabrestFormModified).toBeUndefined();
  });
});

describe("form-checker-contracts: form-modified flag survives re-injection", () => {
  it("reports the first trusted input to the background once", () => {
    const page = loadFormChecker();
    page.fireInput({ isTrusted: true });
    page.fireInput({ isTrusted: true });
    expect(page.marks()).toBe(1);
  });

  it("a copy injected again in the same document recovers the remembered flag", async () => {
    // Extension updated or reloaded: the new copy starts with no input events
    const reinjected = loadFormChecker({ remembered: true });
    expect(await reinjected.hasFormData()).toBe(true);
  });
});

describe("form-checker-contracts: scroll restore is a fallback", () => {
  const position = { x: 0, y: 900 };
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it("restores the saved position when the page is still at the top", async () => {
    const { scrollTo } = loadFormChecker({ position });
    await settle();
    expect(scrollTo).toHaveBeenCalledWith(0, 900);
  });

  it("leaves the page alone when Chrome or the user already scrolled it", async () => {
    const { scrollTo } = loadFormChecker({ position, scrollY: 300 });
    await settle();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("a script injected long after the load only clears the saved entry", async () => {
    const { scrollTo, sent } = loadFormChecker({ position, loadedMsAgo: 60000 });
    await settle();
    expect(sent).toContainEqual({ action: "takeScrollPosition" });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
