(() => {
  const mainUrl = chrome.runtime.getURL("js/content/main.js");
  import(mainUrl).catch((err) => {
    console.error("[CF NEXUS] Failed to initialize content modules:", err);
  });
})();
