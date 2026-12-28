import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");
const locales = readdirSync("_locales");
const messages = (locale) => JSON.parse(read(`_locales/${locale}/messages.json`));
const en = messages("en");

const PAGES = ["src/popup/popup.html", "src/options/options.html", "src/pages/onboarding.html"];
// Names, units, addresses and key names
const SAME_IN_EVERY_LANGUAGE =
  /^(TabRest( ·)?|RAM|\d+ (MB|GB)|chrome:\/\/\S+|Alt\+Shift\+\w+)$/;
const SCRIPTS = readdirSync("src", { recursive: true })
  .filter((path) => path.endsWith(".js"))
  .map((path) => `src/${path}`);
const tagsOf = (html) => html.match(/<[a-z][^>]*>/gi);

describe("every language names itself", () => {
  // Used for <html lang> and Intl, so a wrong value shows the wrong language
  it.each(locales)("%s", (locale) => {
    expect(messages(locale).localeCode?.message).toBe(locale.replace("_", "-"));
  });
});

describe.each(PAGES)("%s", (page) => {
  const tags = tagsOf(read(page));

  it("translates every tooltip", () => {
    const missing = tags
      // The theme button gets its tooltip from updateThemeIcon()
      .filter((tag) => / title="/.test(tag) && !tag.includes('id="theme-toggle"'))
      .filter((tag) => !(tag.match(/data-i18n-title="([^"]+)"/)?.[1] in en));
    expect(missing).toEqual([]);
  });

  it("translates every duration", () => {
    const untranslated = [
      ...read(page).matchAll(/<(option|button)([^>]*)>\d[\d.]* (?:min|hour|second)/g),
    ].filter(([, , attributes]) => !attributes.includes("data-i18n-duration="));
    expect(untranslated.map(([tag]) => tag)).toEqual([]);
  });

  it("translates every text", () => {
    const untranslated = [...read(page).matchAll(/<([a-z]\w*)([^>]*)>([^<]*)/g)]
      .filter(([, tag, attributes]) => tag !== "script" && !/ data-i18n(-duration)?="/.test(attributes))
      .map(([, , , text]) => text.replace(/&\w+;/g, " ").trim())
      .filter((text) => /[a-z]{2}/i.test(text) && !SAME_IN_EVERY_LANGUAGE.test(text));
    expect(untranslated).toEqual([]);
  });

  it("only uses message keys that exist", () => {
    const used = [...read(page).matchAll(/ data-i18n(?:-title|-placeholder)?="([^"]+)"/g)];
    expect(used.map(([, key]) => key).filter((key) => !(key in en))).toEqual([]);
  });
});

describe("text built in scripts", () => {
  it.each(["src/popup/popup.js", "src/options/options.js"])("%s has no fixed tooltips", (path) => {
    expect(read(path).match(/title(?:="|: "| = "| = `)[A-Z][^"`]*/g) ?? []).toEqual([]);
  });

  it.each(SCRIPTS)("%s has no fixed messages", (path) => {
    // Text put on the page or in a notification, or an error the popup shows as a toast
    const fixed = read(path).match(
      /(?:showToast|showStatus)\(\s*["`].*|error: ["`][A-Z]\w+ .*|">[A-Z]\w+ \w+.*|["`][^"`\n]*(?:Tab unloaded|RAM usage|Inactive for).*|title: .*\|\| "New Tab".*/g,
    );
    // Written into the report for the maintainers, not shown as a message
    expect(path.endsWith("log-collector.js") ? [] : (fixed ?? [])).toEqual([]);
  });

  it("only uses message keys that exist", () => {
    const used = SCRIPTS.flatMap((path) =>
      [...read(path).matchAll(/\b(?:t|tooltip)\("(\w+)"/g)].map(([, key]) => key),
    );
    expect(used.filter((key) => !(key in en))).toEqual([]);
  });
});
