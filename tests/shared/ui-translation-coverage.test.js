import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");
const locales = readdirSync("_locales");
const messages = (locale) => JSON.parse(read(`_locales/${locale}/messages.json`));
const en = messages("en");

const PAGES = ["src/popup/popup.html", "src/options/options.html", "src/pages/onboarding.html"];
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
});

describe("text built in scripts", () => {
  it.each(["src/popup/popup.js", "src/options/options.js"])("%s has no fixed tooltips", (path) => {
    expect(read(path).match(/title(?:="|: "| = "| = `)[A-Z][^"`]*/g) ?? []).toEqual([]);
  });

  it("only uses message keys that exist", () => {
    const used = ["src/popup/popup.js", "src/options/options.js", "src/shared/theme.js"].flatMap(
      (path) => [...read(path).matchAll(/\b(?:t|tooltip)\("(\w+)"/g)].map(([, key]) => key),
    );
    expect(used.filter((key) => !(key in en))).toEqual([]);
  });
});
