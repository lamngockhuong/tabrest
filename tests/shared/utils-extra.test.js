import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTabSafe,
  getBrowserInfo,
  faviconUrlFor,
  isSafeHttpUrl,
  notifyAutoUnload,
  notifyUnloadBlocked,
  queryCurrentWindowTabs,
  unwrapHostname,
} from "../../src/shared/utils.js";

const stubUserAgent = (ua) => {
  vi.stubGlobal("navigator", { userAgent: ua });
};

describe("getBrowserInfo", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects Edge", () => {
    stubUserAgent(
      "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0.0.0 Edg/120.0.0.0",
    );
    const info = getBrowserInfo();
    expect(info.name).toBe("Edge");
    expect(info.version).toMatch(/^\d+/);
    expect(info.shortcutsUrl).toBe("edge://extensions/shortcuts");
  });

  it("detects Opera via OPR/", () => {
    stubUserAgent("Mozilla/5.0 Chrome/120.0.0.0 OPR/106.0.0.0");
    const info = getBrowserInfo();
    expect(info.name).toBe("Opera");
    expect(info.shortcutsUrl).toBe("opera://extensions/shortcuts");
  });

  it("detects Brave", () => {
    stubUserAgent("Mozilla/5.0 Chrome/120.0.0.0 Brave/1.60");
    const info = getBrowserInfo();
    expect(info.name).toBe("Brave");
    expect(info.shortcutsUrl).toBe("brave://extensions/shortcuts");
  });

  it("detects Vivaldi", () => {
    stubUserAgent("Mozilla/5.0 Chrome/120.0.0.0 Vivaldi/6.5");
    const info = getBrowserInfo();
    expect(info.name).toBe("Vivaldi");
    expect(info.shortcutsUrl).toBe("vivaldi://extensions/shortcuts");
  });

  it("detects Arc using Chrome shortcuts URL", () => {
    stubUserAgent("Mozilla/5.0 Chrome/120.0.0.0 Arc/1.0");
    const info = getBrowserInfo();
    expect(info.name).toBe("Arc");
    expect(info.shortcutsUrl).toBe("chrome://extensions/shortcuts");
  });

  it("falls back to Chrome", () => {
    stubUserAgent("Mozilla/5.0 (Macintosh) Chrome/120.5.6.7 Safari/537.36");
    const info = getBrowserInfo();
    expect(info.name).toBe("Chrome");
    expect(info.version).toBe("120.5.6.7");
  });

  it("returns null version when not extractable", () => {
    stubUserAgent("Mozilla/5.0 Edg/");
    const info = getBrowserInfo();
    expect(info.name).toBe("Edge");
    expect(info.version).toBe(null);
  });
});

describe("unwrapHostname", () => {
  it("strips IPv6 brackets", () => {
    expect(unwrapHostname("[::1]")).toBe("::1");
    expect(unwrapHostname("[2001:db8::1]")).toBe("2001:db8::1");
  });

  it("returns plain hostname unchanged", () => {
    expect(unwrapHostname("example.com")).toBe("example.com");
  });

  it("handles empty / nullish", () => {
    expect(unwrapHostname("")).toBe("");
    expect(unwrapHostname(null)).toBe("");
    expect(unwrapHostname(undefined)).toBe("");
  });
});

describe("isSafeHttpUrl", () => {
  it("accepts http and https", () => {
    expect(isSafeHttpUrl("http://example.com")).toBe(true);
    expect(isSafeHttpUrl("https://example.com/page?a=1")).toBe(true);
  });

  it("rejects other protocols", () => {
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeHttpUrl("chrome://extensions")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>")).toBe(false);
  });

  it("rejects malformed / non-string input", () => {
    expect(isSafeHttpUrl("")).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl(undefined)).toBe(false);
    expect(isSafeHttpUrl(123)).toBe(false);
    expect(isSafeHttpUrl("not a url")).toBe(false);
  });
});

describe("faviconUrlFor", () => {
  it("points http(s) pages at Chrome's favicon store, never at the site", () => {
    const url = faviconUrlFor("https://example.com/a?b=1&c=2");
    expect(url.startsWith("chrome-extension://test/_favicon/?")).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get("pageUrl")).toBe("https://example.com/a?b=1&c=2");
    expect(params.get("size")).toBe("32");
  });

  it("returns an empty string for anything but http(s)", () => {
    for (const pageUrl of ["chrome://extensions", "javascript:alert(1)", "data:image/png,x", "", null]) {
      expect(faviconUrlFor(pageUrl)).toBe("");
    }
  });
});

describe("queryCurrentWindowTabs", () => {
  it("queries the given window and keeps the extra filter", async () => {
    await queryCurrentWindowTabs({ active: true }, 7);
    expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 7, active: true });
  });

  it.each([[undefined], [null], [-1]])("uses Chrome's current window for id %s", async (id) => {
    await queryCurrentWindowTabs({}, id);
    expect(chrome.tabs.query).toHaveBeenCalledWith({ currentWindow: true });
  });
});

describe("createTabSafe", () => {
  const NO_WINDOW = () => Promise.reject(new Error("No current window"));

  it("creates the tab directly when a current window exists", async () => {
    chrome.tabs.create.mockResolvedValueOnce({ id: 42 });
    const tab = await createTabSafe({ url: "https://example.com" });
    expect(tab).toEqual({ id: 42 });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(chrome.windows.getLastFocused).not.toHaveBeenCalled();
  });

  it("retries in the last focused window on 'No current window'", async () => {
    // Without the fix this rejection escapes as an unhandled promise rejection
    // (reported to Sentry as "No current window"). The helper must recover.
    chrome.tabs.create.mockImplementationOnce(NO_WINDOW);
    chrome.tabs.create.mockResolvedValueOnce({ id: 7, windowId: 1 });
    chrome.windows.getLastFocused.mockResolvedValueOnce({ id: 1 });

    const tab = await createTabSafe({ url: "https://example.com" });

    expect(tab).toEqual({ id: 7, windowId: 1 });
    expect(chrome.tabs.create).toHaveBeenLastCalledWith({
      url: "https://example.com",
      windowId: 1,
    });
  });

  it("opens a new window when no window exists at all", async () => {
    chrome.tabs.create.mockImplementationOnce(NO_WINDOW);
    chrome.windows.getLastFocused.mockRejectedValueOnce(new Error("No current window"));
    chrome.windows.create.mockResolvedValueOnce({ id: 5, tabs: [{ id: 99 }] });

    const tab = await createTabSafe({ url: "https://example.com" });

    expect(chrome.windows.create).toHaveBeenCalledWith({ url: "https://example.com" });
    expect(tab).toEqual({ id: 99 });
  });

  it("re-throws non-window errors so real bugs still surface", async () => {
    chrome.tabs.create.mockImplementationOnce(() => Promise.reject(new Error("Tab boom")));
    await expect(createTabSafe({ url: "https://example.com" })).rejects.toThrow("Tab boom");
    expect(chrome.windows.getLastFocused).not.toHaveBeenCalled();
  });

  it("creates the tab in the given window", async () => {
    await createTabSafe({ url: "https://example.com" }, 2);
    expect(chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({
      url: "https://example.com",
      windowId: 2,
    });
  });

  it("lets Chrome choose the window when the given one is closed", async () => {
    chrome.tabs.create.mockRejectedValueOnce(new Error("No window with id: 2."));
    chrome.tabs.create.mockResolvedValueOnce({ id: 7 });
    await expect(createTabSafe({ url: "https://example.com" }, 2)).resolves.toEqual({ id: 7 });
    expect(chrome.tabs.create).toHaveBeenLastCalledWith({ url: "https://example.com" });
  });

  it("re-throws other errors for a given window without a second try", async () => {
    chrome.tabs.create.mockRejectedValueOnce(new Error("Tab boom"));
    await expect(createTabSafe({ url: "https://example.com" }, 2)).rejects.toThrow("Tab boom");
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, null, -1, -2])("ignores the window id %s", async (windowId) => {
    await createTabSafe({ url: "https://example.com" }, windowId);
    expect(chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: "https://example.com" });
  });
});

describe("notifyAutoUnload", () => {
  it("creates timer notification with truncated long titles", () => {
    const longTitle = "a".repeat(60);
    notifyAutoUnload(longTitle, "timer", "Inactive 30 minutes");

    expect(chrome.notifications.create).toHaveBeenCalledTimes(1);
    const [id, opts] = chrome.notifications.create.mock.calls[0];
    expect(id).toMatch(/^tabrest-\d+$/);
    expect(opts.title).toBe("notifyTimerTitle");
    expect(opts.message).toContain("...");
    expect(opts.message).toContain("Inactive 30 minutes");
    expect(opts.silent).toBe(true);
    expect(opts.iconUrl).toContain("icons/icon-48.png");
  });

  it("creates RAM notification without truncation for short titles", () => {
    notifyAutoUnload("Short Title", "memory", "RAM 85%");
    const [, opts] = chrome.notifications.create.mock.calls[0];
    expect(opts.title).toBe("notifyRamTitle");
    expect(opts.message).not.toContain("...");
    expect(opts.message).toContain("Short Title");
  });

  it("falls back to a translated name for an empty title", () => {
    notifyAutoUnload(undefined, "timer", "detail");
    const [, opts] = chrome.notifications.create.mock.calls[0];
    expect(opts.message).toBe("newTab - detail");
  });
});

describe("notifyUnloadBlocked", () => {
  it.each([
    ["pinned", "cannotUnloadPinned"],
    ["whitelist", "cannotUnloadWhitelist"],
    ["audio", "cannotUnloadAudio"],
    ["form", "cannotUnloadForm"],
  ])("shows the localized %s reason with the tab title", (reason, key) => {
    chrome.i18n.getMessage.mockImplementationOnce((k) => `localized ${k}`);
    notifyUnloadBlocked("My Tab", reason);

    const [, opts] = chrome.notifications.create.mock.calls[0];
    expect(opts.title).toBe(`localized ${key}`);
    expect(opts.message).toBe("My Tab");
  });
});
