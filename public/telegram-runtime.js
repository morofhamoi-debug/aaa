(function (global) {
  "use strict";

  function getWebApp() {
    try {
      return global.Telegram && global.Telegram.WebApp ? global.Telegram.WebApp : null;
    } catch {
      return null;
    }
  }

  function getLocationParams(value) {
    try {
      return new URLSearchParams(value || "");
    } catch {
      return new URLSearchParams();
    }
  }

  function getContext() {
    const app = getWebApp();
    const search = getLocationParams(global.location && global.location.search);
    const hashText = String(global.location && global.location.hash || "").replace(/^#/, "");
    const hash = getLocationParams(hashText.charAt(0) === "?" ? hashText.slice(1) : hashText);

    const sdkInitData = app && typeof app.initData === "string" ? app.initData.trim() : "";
    const queryInitData = search.get("tgWebAppData") || hash.get("tgWebAppData") || "";
    const initData = sdkInitData || queryInitData;

    const sdkPlatform = String(app && app.platform || "").toLowerCase();
    const queryPlatform = String(search.get("tgWebAppPlatform") || hash.get("tgWebAppPlatform") || "").toLowerCase();
    const platform = sdkPlatform && sdkPlatform !== "unknown" ? sdkPlatform : queryPlatform || sdkPlatform || "unknown";
    const version = String(app && app.version || search.get("tgWebAppVersion") || hash.get("tgWebAppVersion") || "");
    const hasLaunchParams = Boolean(
      search.has("tgWebAppVersion") || search.has("tgWebAppPlatform") || search.has("tgWebAppData") ||
      hash.has("tgWebAppVersion") || hash.has("tgWebAppPlatform") || hash.has("tgWebAppData")
    );

    // The WebApp SDK can also be loaded by an ordinary website. Its presence alone
    // must never be treated as proof that Telegram opened the page.
    const isMiniAppContext = Boolean(initData || hasLaunchParams || (platform && platform !== "unknown"));

    let mode = "browser";
    if (initData) mode = "telegram_init_data_present";
    else if (isMiniAppContext) mode = "telegram_without_init_data";

    return {
      sdkAvailable: Boolean(app),
      platform,
      version,
      hasLaunchParams,
      hasInitData: Boolean(initData),
      initData,
      isMiniAppContext,
      mode
    };
  }

  function initialize() {
    const app = getWebApp();
    const context = getContext();
    if (!app || !context.isMiniAppContext) return context;

    try { if (typeof app.ready === "function") app.ready(); } catch {}
    try { if (typeof app.expand === "function") app.expand(); } catch {}
    try { if (typeof app.setHeaderColor === "function") app.setHeaderColor("#ffffff"); } catch {}
    try { if (typeof app.setBackgroundColor === "function") app.setBackgroundColor("#ffffff"); } catch {}
    try { if (typeof app.disableVerticalSwipes === "function") app.disableVerticalSwipes(); } catch {}

    return context;
  }

  global.DropzoneTelegram = {
    getWebApp,
    getContext,
    getInitData: function () { return getContext().initData; },
    initialize
  };
})(window);
