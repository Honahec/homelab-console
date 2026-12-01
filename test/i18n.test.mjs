import assert from "node:assert/strict";
import { test } from "node:test";
import { createInstance } from "i18next";
import en from "../src/i18n/en.json" with { type: "json" };
import zh from "../src/i18n/zh-CN.json" with { type: "json" };
import { releaseNotes } from "../src/i18n/release-notes.ts";

test("both locales cover the same messages and interpolation variables", () => {
  const shape = (catalog) =>
    Object.fromEntries(
      Object.entries(catalog).map(([section, messages]) => [
        section,
        Object.fromEntries(
          Object.entries(messages).map(([key, message]) => {
            assert.ok(message.trim(), section + "." + key);
            return [
              key.replace(/_(?:one|other)$/, ""),
              [...message.matchAll(/{{(\w+)}}/g)].map((match) => match[1]).sort(),
            ];
          }),
        ),
      ]),
    );
  assert.deepEqual(shape(en), shape(zh));
});

test("service counts follow each language's plural rules without fallback", async () => {
  const i18n = createInstance();
  await i18n.init({
    lng: "en",
    fallbackLng: false,
    resources: {
      en: { translation: en },
      "zh-CN": { translation: zh },
    },
  });
  const render = (count) => i18n.t("workspace.serviceCount", { id: "demo", count });
  assert.equal(render(1), "demo · 1 service");
  assert.equal(render(2), "demo · 2 services");
  await i18n.changeLanguage("zh-CN");
  assert.equal(render(1), "demo · 1 个服务");
});

test("release notes select the requested language and retain older entries", () => {
  const notes = "### English\r\n- Added a setting.\r\n\r\n### 中文\r\n- 新增设置。";
  assert.equal(releaseNotes(notes, "en"), "- Added a setting.");
  assert.equal(releaseNotes(notes, "zh-CN"), "- 新增设置。");
  assert.equal(releaseNotes("- Updated.", "zh-CN"), "- Updated.");
  assert.equal(releaseNotes("### English\n- Updated.", "zh-CN"), "- Updated.");
});
