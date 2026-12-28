import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/background/pause-manager.js", () => ({
  isPaused: vi.fn(() => Promise.resolve(false)),
}));

vi.mock("../../src/background/snooze-manager.js", () => ({
  isTabSnoozed: vi.fn(() => Promise.resolve(false)),
}));

import { discardTab } from "../../src/background/unload-manager.js";

const DELAY_MS = 3000;
const settings = {
  showSuspendWarning: true,
  suspendWarningDelayMs: DELAY_MS,
  whitelist: [],
  blacklist: [],
};

// The inline declarations a browser would keep: a later declaration wins unless
// an earlier one is !important, and `all` resets every property but direction.
function resolveInlineStyle(cssText) {
  const kept = {};
  const apply = (name, value, important) => {
    if (kept[name]?.important && !important) return;
    kept[name] = { value, important };
  };
  for (const declaration of cssText.split(";").filter((d) => d.trim())) {
    const [name, rawValue] = declaration.split(":").map((part) => part.trim());
    const important = /\s*!important$/.test(rawValue);
    const value = rawValue.replace(/\s*!important$/, "");
    if (name === "all") {
      for (const other of Object.keys(kept)) {
        if (other !== "direction") apply(other, value, important);
      }
    }
    apply(name, value, important);
  }
  return kept;
}

function createElement(tagName) {
  return {
    tagName,
    style: {},
    children: [],
    append(...nodes) {
      this.children.push(...nodes);
    },
    attachShadow() {
      this.shadow = createElement("#shadow-root");
      return this.shadow;
    },
    showPopover: vi.fn(),
    remove: vi.fn(),
  };
}

describe("suspend warning toast", () => {
  let documentElement;

  beforeEach(() => {
    vi.useFakeTimers();
    documentElement = { appendChild: vi.fn() };
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", { createElement, documentElement });
    chrome.tabs.get.mockResolvedValue({
      id: 1,
      url: "https://a.com",
      active: false,
      discarded: false,
      pinned: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Runs the function the worker sends to the page and returns the toast host.
  async function showToast() {
    discardTab(1, { settings, auto: true });
    await vi.waitFor(() => expect(chrome.scripting.executeScript).toHaveBeenCalled());
    const { func, args } = chrome.scripting.executeScript.mock.calls[0][0];
    func(...args);
    return documentElement.appendChild.mock.calls[0][0];
  }

  it("is fixed at the top right of the window", async () => {
    const style = resolveInlineStyle((await showToast()).style.cssText);
    expect(style.position.value).toBe("fixed");
    expect(style.top.value).toBe("16px");
    expect(style.right.value).toBe("16px");
    expect(style["z-index"].value).toBe("2147483647");
  });

  it("keeps every host style over the page's !important rules", async () => {
    const style = resolveInlineStyle((await showToast()).style.cssText);
    expect(style.all.value).toBe("initial");
    const overridable = Object.keys(style).filter((name) => !style[name].important);
    expect(overridable).toEqual([]);
  });

  it("leaves no pseudo-element of the host for page rules to draw", async () => {
    const host = await showToast();
    const [css] = host.shadow.children;
    expect(css.textContent).toContain(
      ":host::before,:host::after,:host::backdrop{display:none!important}",
    );
    // A flex container takes no ::first-letter
    expect(resolveInlineStyle(host.style.cssText).display?.value).toBe("flex");
  });

  it("opens in the top layer", async () => {
    const host = await showToast();
    expect(host.popover).toBe("manual");
    expect(host.showPopover).toHaveBeenCalledTimes(1);
  });

  it("is removed after the delay even when the top layer is unavailable", async () => {
    const createWithoutTopLayer = (tagName) => ({
      ...createElement(tagName),
      showPopover: undefined,
    });
    vi.stubGlobal("document", { createElement: createWithoutTopLayer, documentElement });
    const host = await showToast();
    expect(host.remove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DELAY_MS);
    expect(host.remove).toHaveBeenCalledTimes(1);
    expect(window.__tabrestSuspendWarningShown).toBeUndefined();
  });
});
