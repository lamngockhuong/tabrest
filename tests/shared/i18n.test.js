import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatMinutesShort,
  formatRelativeTime,
  formatUnit,
  getUILanguage,
  localizeHtml,
  t,
} from "../../src/shared/i18n.js";

describe("t", () => {
  it("returns translated message when present", () => {
    chrome.i18n.getMessage.mockReturnValueOnce("Hello world");
    expect(t("greeting")).toBe("Hello world");
    expect(chrome.i18n.getMessage).toHaveBeenCalledWith("greeting", undefined);
  });

  it("falls back to key when no translation exists", () => {
    chrome.i18n.getMessage.mockReturnValueOnce("");
    expect(t("missing.key")).toBe("missing.key");
  });

  it("forwards substitutions", () => {
    chrome.i18n.getMessage.mockReturnValueOnce("Hello $1");
    t("greet", ["Khuong"]);
    expect(chrome.i18n.getMessage).toHaveBeenCalledWith("greet", ["Khuong"]);
  });
});

describe("getUILanguage", () => {
  it("delegates to chrome.i18n.getUILanguage", () => {
    chrome.i18n.getUILanguage.mockReturnValueOnce("vi");
    expect(getUILanguage()).toBe("vi");
  });
});

describe("localizeHtml", () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  const setup = (selectorMap) => {
    globalThis.document = {
      documentElement: { lang: "en" },
      querySelectorAll: vi.fn((sel) => selectorMap[sel] || []),
    };
  };

  it("replaces text content for [data-i18n] elements", () => {
    const el = {
      getAttribute: vi.fn(() => "key.text"),
      textContent: "",
    };
    setup({ "[data-i18n]": [el] });
    chrome.i18n.getMessage.mockImplementation((k) => (k === "key.text" ? "Translated" : ""));

    localizeHtml();

    expect(el.textContent).toBe("Translated");
  });

  it("puts data-i18n-arg into the message", () => {
    const attributes = { "data-i18n": "nTabs", "data-i18n-arg": "6" };
    const el = { getAttribute: (name) => attributes[name] ?? null, textContent: "" };
    setup({ "[data-i18n]": [el] });
    chrome.i18n.getMessage.mockImplementation((k, arg) => (k === "nTabs" ? `${arg} thẻ` : ""));

    localizeHtml();

    expect(el.textContent).toBe("6 thẻ");
  });

  it("replaces placeholder for [data-i18n-placeholder]", () => {
    const el = {
      getAttribute: vi.fn(() => "key.ph"),
      placeholder: "",
    };
    setup({ "[data-i18n-placeholder]": [el] });
    chrome.i18n.getMessage.mockImplementation((k) => (k === "key.ph" ? "Type here" : ""));

    localizeHtml();

    expect(el.placeholder).toBe("Type here");
  });

  it("replaces title for [data-i18n-title]", () => {
    const el = {
      getAttribute: vi.fn(() => "key.tip"),
      title: "",
    };
    setup({ "[data-i18n-title]": [el] });
    chrome.i18n.getMessage.mockImplementation((k) => (k === "key.tip" ? "Tooltip" : ""));

    localizeHtml();

    expect(el.title).toBe("Tooltip");
  });

  it("leaves elements untouched when translation missing", () => {
    const el = {
      getAttribute: vi.fn(() => "missing"),
      textContent: "Original",
    };
    setup({ "[data-i18n]": [el] });
    chrome.i18n.getMessage.mockReturnValue("");

    localizeHtml();

    expect(el.textContent).toBe("Original");
  });

  it("sets the page language to the language of the messages", () => {
    setup({});
    chrome.i18n.getMessage.mockImplementation((k) => (k === "localeCode" ? "pt-BR" : ""));

    localizeHtml();

    expect(document.documentElement.lang).toBe("pt-BR");
  });

  it("formats durations for [data-i18n-duration]", () => {
    const els = ["2 hour", "30 minute short", "1.5 second"].map((value) => ({
      getAttribute: () => value,
      textContent: "",
    }));
    setup({ "[data-i18n-duration]": els });
    chrome.i18n.getMessage.mockImplementation((k) => (k === "localeCode" ? "vi" : ""));

    localizeHtml();

    expect(els.map((el) => el.textContent)).toEqual(["2 giờ", "30 phút", "1,5 giây"]);
  });
});

describe("durations", () => {
  const messages = {
    en: { localeCode: "en", justNow: "just now", timeAgo: "$1 ago" },
    vi: { localeCode: "vi", justNow: "vừa xong", timeAgo: "$1 trước" },
    ja: { localeCode: "ja" },
  };
  const useLanguage = (lang) =>
    chrome.i18n.getMessage.mockImplementation((k, subs) =>
      (messages[lang][k] ?? "").replace("$1", subs?.[0]),
    );
  const MINUTE = 60_000;

  it.each([
    ["en", ["5m", "2h", "1h20m"]],
    ["vi", ["5 phút", "2 giờ", "1 giờ 20 phút"]],
    ["ja", ["5 分", "2 時間", "1 時間 20 分"]],
  ])("formatMinutesShort in %s", (lang, expected) => {
    useLanguage(lang);
    expect([5, 120, 80].map(formatMinutesShort)).toEqual(expected);
  });

  it("formatUnit uses the plural forms of the language", () => {
    chrome.i18n.getMessage.mockReturnValue("ru");
    expect([1, 2, 5].map((n) => formatUnit(n, "minute"))).toEqual([
      "1 минута",
      "2 минуты",
      "5 минут",
    ]);
  });

  it.each([
    ["en", ["just now", "5m ago", "3h ago", "yesterday", "3d ago"]],
    ["vi", ["vừa xong", "5 phút trước", "3 giờ trước", "Hôm qua", "3 ngày trước"]],
  ])("formatRelativeTime in %s", (lang, expected) => {
    useLanguage(lang);
    const ages = [0, 5 * MINUTE, 180 * MINUTE, 1500 * MINUTE, 4400 * MINUTE];
    expect(ages.map((age) => formatRelativeTime(Date.now() - age).toLowerCase())).toEqual(
      expected.map((text) => text.toLowerCase()),
    );
  });
});
