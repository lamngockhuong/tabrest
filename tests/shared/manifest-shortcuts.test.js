import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const { commands } = JSON.parse(read("manifest.json"));
const defaultKey = (command) => commands[command].suggested_key.default;

// data-i18n label on the Options page -> command it documents
const OPTIONS_LABEL_TO_COMMAND = {
  unloadCurrent: "unload-current",
  unloadOthers: "unload-others",
  unloadRight: "unload-right",
  unloadLeft: "unload-left",
};

describe("shortcuts shown in the UI match manifest.json", () => {
  it("Options page lists every command with its default key", () => {
    const rows = read("src/options/options.html").matchAll(
      /<div class="shortcut"><kbd>([^<]+)<\/kbd>\s*<span data-i18n="([^"]+)">/g,
    );
    const shown = Object.fromEntries(
      [...rows].map(([, key, label]) => [OPTIONS_LABEL_TO_COMMAND[label] ?? label, key]),
    );
    const expected = Object.fromEntries(
      Object.keys(commands).map((command) => [command, defaultKey(command)]),
    );

    expect(shown).toEqual(expected);
  });

  it("onboarding hint shows the unload-current key", () => {
    const [, key] = read("src/pages/onboarding/render-done.js").match(
      /const SHORTCUT_KEYS = "([^"]+)"/,
    );

    expect(key).toBe(defaultKey("unload-current"));
  });

  it("unload-current avoids Alt+Shift+D, which Chrome 160+ uses to duplicate a tab", () => {
    expect(defaultKey("unload-current")).not.toBe("Alt+Shift+D");
  });
});
