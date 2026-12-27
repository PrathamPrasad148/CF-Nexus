import { loadSettings } from "../shared/storage.js";
import { initThemeController } from "../shared/theme.js";
import { parseCodeforcesRoute } from "./bridge.js";
import { mountContestEnhancer } from "./contest-enhancer.js";
import { mountFloatingPanel } from "./floating-panel.js";
import { mountMathImageEnhancer } from "./math-images.js";
import { mountProblemEnhancer } from "./problem-enhancer.js";
import { mountProblemsetEnhancer } from "./problemset-enhancer.js";
import { mountProfileEnhancer } from "./profile-enhancer.js";

async function bootstrap() {
  if (window.__cfnInitialized) return;
  window.__cfnInitialized = true;

  // Skip enhancement injection on Cloudflare verification interstitials
  if (
    document.getElementById("cf-wrapper") ||
    document.getElementById("challenge-form") ||
    document.title === "Just a moment..."
  ) {
    return;
  }

  const themeController = initThemeController({ syncMirror: true });
  await themeController.readyPromise;

  const settings = await loadSettings();
  mountMathImageEnhancer(document);
  await mountFloatingPanel({ themeController });

  const route = parseCodeforcesRoute(window.location.pathname);
  document.documentElement.setAttribute("data-cfn-route", route.page);

  if (route.page === "profile") {
    await mountProfileEnhancer({ handle: route.handle, settings });
  } else if (route.page === "problemset") {
    await mountProblemsetEnhancer({ settings });
  } else if (route.page === "problem") {
    await mountProblemEnhancer({ route, settings });
  } else if (
    route.page === "contests" ||
    route.page === "standings" ||
    route.page === "contest" ||
    route.page === "calendar"
  ) {
    await mountContestEnhancer({ route, settings });
  }
}

bootstrap().catch((err) => {
  console.error("[CF NEXUS] Bootstrap error:", err);
});
