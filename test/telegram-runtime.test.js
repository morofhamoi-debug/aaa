import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../public/telegram-runtime.js", import.meta.url), "utf8");

function loadRuntime({ search = "", hash = "", webApp = null } = {}) {
  const window = {
    location: { search, hash },
    Telegram: webApp ? { WebApp: webApp } : undefined
  };
  vm.runInNewContext(source, { window, URLSearchParams });
  return window.DropzoneTelegram;
}

test("does not mistake a normal browser with the Telegram SDK loaded for a Mini App", () => {
  const runtime = loadRuntime({ webApp: { initData: "", platform: "unknown" } });
  const context = runtime.getContext();
  assert.equal(context.sdkAvailable, true);
  assert.equal(context.isMiniAppContext, false);
  assert.equal(context.mode, "browser");
});

test("recognizes Telegram WebView launch parameters even when initData is absent", () => {
  const runtime = loadRuntime({
    webApp: { initData: "", platform: "ios" },
    search: "?tgWebAppVersion=8.0&tgWebAppPlatform=ios"
  });
  const context = runtime.getContext();
  assert.equal(context.isMiniAppContext, true);
  assert.equal(context.hasInitData, false);
  assert.equal(context.mode, "telegram_without_init_data");
});

test("recognizes a Mini App when signed initData is present", () => {
  const runtime = loadRuntime({ webApp: { initData: "auth_date=1&hash=abc", platform: "ios" } });
  const context = runtime.getContext();
  assert.equal(context.isMiniAppContext, true);
  assert.equal(context.hasInitData, true);
  assert.equal(context.mode, "telegram_init_data_present");
});
