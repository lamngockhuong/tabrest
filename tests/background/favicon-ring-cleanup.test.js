import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearLeftoverFaviconRing, discardTab } from "../../src/background/unload-manager.js";

const SITE_ICON = "data:image/png;base64,AAAA";

// Runs a function the worker sends to the page, on a page without any icon
function createPage({ siteIconLoads = false, links = [] } = {}) {
  const page = { links };
  const createElement = (tag) => {
    if (tag === "canvas") {
      const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
      return { getContext: () => ctx, toDataURL: () => "data:image/png;base64,UklORw==" };
    }
    const link = {
      getAttribute: (name) => link[name],
      remove: () => {
        page.links = page.links.filter((other) => other !== link);
      },
    };
    return link;
  };
  const head = { appendChild: (link) => page.links.push(link) };
  vi.stubGlobal("window", {});
  vi.stubGlobal("location", { origin: "https://a.com" });
  vi.stubGlobal("document", {
    head,
    createElement,
    querySelector: () => page.links[0] ?? null,
    querySelectorAll: () => [...page.links],
  });
  vi.stubGlobal(
    "Image",
    class {
      set src(_url) {
        queueMicrotask(() => (siteIconLoads ? this.onload() : this.onerror()));
      }
    },
  );
  chrome.scripting.executeScript.mockImplementation(({ func, args }) =>
    Promise.resolve(func(...args)),
  );
  return page;
}

describe("favicon ring after a tab wakes", () => {
  let page;
  let tab;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    page = createPage();
    tab = { id: 1, url: "https://a.com", active: false, discarded: false, status: "complete" };
    chrome.tabs.get.mockImplementation(async () => ({ ...tab }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    chrome.scripting.executeScript.mockReset();
  });

  // The icon Chrome keeps while the tab sleeps, and at times after it wakes
  async function ringIcon() {
    const discarded = discardTab(1, { settings: { showFaviconIndicator: true, whitelist: [] } });
    await vi.runAllTimersAsync();
    expect(await discarded).toBe(true);
    const [link] = page.links;
    page = createPage();
    chrome.scripting.executeScript.mockClear();
    return link.href;
  }

  it("marks the ring without changing the image data", async () => {
    expect((await ringIcon()).split("#")[0]).toBe("data:image/png;base64,UklORw==");
  });

  it("offers an empty icon for a moment, then leaves the page as it was", async () => {
    tab.favIconUrl = await ringIcon();
    const cleared = clearLeftoverFaviconRing(tab);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.links).toMatchObject([{ rel: "icon", href: "data:," }]);
    await vi.runAllTimersAsync();
    await cleared;
    expect(page.links).toEqual([]);
  });

  it("keeps an icon the site puts in the borrowed link", async () => {
    tab.favIconUrl = await ringIcon();
    const cleared = clearLeftoverFaviconRing(tab);
    await vi.advanceTimersByTimeAsync(0);
    page.links[0].href = "https://a.com/badge.png";
    await vi.runAllTimersAsync();
    await cleared;
    expect(page.links).toMatchObject([{ href: "https://a.com/badge.png" }]);
  });

  it.each([
    ["the site has an icon that is only slow", { siteIconLoads: true }],
    ["the page names its own icon", { links: [{ rel: "icon", href: "https://a.com/i.png" }] }],
  ])("leaves the page alone when %s", async (_name, options) => {
    tab.favIconUrl = await ringIcon();
    page = createPage(options);
    const before = [...page.links];
    const cleared = clearLeftoverFaviconRing(tab);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.links).toEqual(before);
    await vi.runAllTimersAsync();
    await cleared;
  });

  it("does not touch a tab that sleeps or shows another icon", async () => {
    await clearLeftoverFaviconRing({ ...tab, favIconUrl: await ringIcon(), discarded: true });
    await clearLeftoverFaviconRing({ ...tab, favIconUrl: SITE_ICON });
    await clearLeftoverFaviconRing(tab);
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });
});
