import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCENT_PRESETS,
  applyThemeToDocument,
  normalizeAccentColor,
  normalizeThemeMode,
  readLocalThemeMirror,
  resolveTheme,
  writeLocalThemeMirror,
} from "../extension/js/shared/theme.js";
import { parseCodeforcesRoute } from "../extension/js/content/bridge.js";
import { getDefaultStorage, saveSettings } from "../extension/js/shared/storage.js";
import {
  FORMULA_IMAGE_CLASS,
  FORMULA_TRANSPARENT_CLASS,
  FORMULA_WHITE_CLASS,
  GRAPHICS_IMAGE_CLASS,
  analyzeImagePixels,
  applyMathImageClass,
  classifyMathImage,
} from "../extension/js/content/math-images.js";

function createFakeDoc() {
  const attrs = new Map();
  return {
    attrs,
    documentElement: {
      style: {},
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
    },
  };
}

function createFakeLocalStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

test("resolves Dark, Light, and System themes accurately", () => {
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(normalizeThemeMode("invalid"), "dark");
  assert.equal(normalizeAccentColor("invalid"), "emerald");
  assert.ok("emerald" in ACCENT_PRESETS);
});

test("applies theme attributes and color-scheme cleanly to documentElement", () => {
  const doc = createFakeDoc();

  const resolvedDark = applyThemeToDocument(doc, {
    themeMode: "dark",
    accentColor: "emerald",
    globalRedesign: true,
    systemPrefersDark: false,
  });
  assert.equal(resolvedDark, "dark");
  assert.equal(doc.attrs.get("data-cfn-theme-mode"), "dark");
  assert.equal(doc.attrs.get("data-cfn-resolved-theme"), "dark");
  assert.equal(doc.attrs.get("data-cfn-accent"), "emerald");
  assert.equal(doc.attrs.get("data-cfn-redesign"), "true");
  assert.equal(doc.documentElement.style.colorScheme, "dark");

  const resolvedSysLight = applyThemeToDocument(doc, {
    themeMode: "system",
    accentColor: "teal",
    globalRedesign: true,
    systemPrefersDark: false,
  });
  assert.equal(resolvedSysLight, "light");
  assert.equal(doc.attrs.get("data-cfn-theme-mode"), "system");
  assert.equal(doc.attrs.get("data-cfn-resolved-theme"), "light");
  assert.equal(doc.attrs.get("data-cfn-accent"), "teal");
  assert.equal(doc.documentElement.style.colorScheme, "light");
});

test("persists and restores theme mirror for zero-flash page boot", () => {
  const store = createFakeLocalStorage();
  writeLocalThemeMirror(
    { themeMode: "system", accentColor: "cyan", globalRedesign: true },
    store
  );
  const read = readLocalThemeMirror(store);
  assert.deepEqual(read, {
    themeMode: "system",
    accentColor: "cyan",
    globalRedesign: true,
  });
});

test("classifies all Codeforces routes cleanly", () => {
  assert.deepEqual(parseCodeforcesRoute("/profile/Benq"), { page: "profile", handle: "Benq" });
  assert.deepEqual(parseCodeforcesRoute("/problemset"), { page: "problemset" });
  assert.deepEqual(parseCodeforcesRoute("/problemset/page/3"), { page: "problemset" });
  assert.deepEqual(parseCodeforcesRoute("/problemset/problem/1950/A"), {
    page: "problem",
    source: "problemset",
    contestId: 1950,
    index: "A",
  });
  assert.deepEqual(parseCodeforcesRoute("/contest/1950/problem/C"), {
    page: "problem",
    source: "contest",
    contestId: 1950,
    index: "C",
  });
  assert.deepEqual(parseCodeforcesRoute("/contest/1950/standings"), {
    page: "standings",
    source: "contest",
    contestId: 1950,
  });
  assert.deepEqual(parseCodeforcesRoute("/contests"), { page: "contests" });
  assert.deepEqual(parseCodeforcesRoute("/calendar"), { page: "calendar" });
  assert.deepEqual(parseCodeforcesRoute("/contest/1950/my"), {
    page: "contest",
    source: "contest",
    contestId: 1950,
  });
  assert.deepEqual(parseCodeforcesRoute("/"), { page: "general" });
});

function createMockImg({
  className = "",
  src = "",
  alt = "",
  dataLatex = "",
  inHeader = false,
  inNexusUi = false,
  inStatement = true,
  pixelKind,
  naturalHeight = 24,
} = {}) {
  const classes = new Set(className ? className.split(/\s+/).filter(Boolean) : []);
  return {
    tagName: "IMG",
    className,
    src,
    alt,
    inHeader,
    inNexusUi,
    inStatement,
    pixelKind,
    complete: true,
    naturalWidth: 100,
    naturalHeight,
    getAttribute(name) {
      if (name === "src") return src;
      if (name === "alt") return alt;
      if (name === "data-latex") return dataLatex;
      if (name === "class") return Array.from(classes).join(" ");
      return "";
    },
    classList: {
      contains: (c) => classes.has(c),
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
    },
  };
}

function makePixelBuffer(pixels) {
  const data = new Uint8ClampedArray(pixels.length * 4);
  for (let i = 0; i < pixels.length; i += 1) {
    data[i * 4] = pixels[i][0];
    data[i * 4 + 1] = pixels[i][1];
    data[i * 4 + 2] = pixels[i][2];
    data[i * 4 + 3] = pixels[i][3];
  }
  return data;
}

test("analyzes bitmap pixel distributions to distinguish formulas, diagrams, and photos", () => {
  const transFormula = makePixelBuffer([
    ...Array(80).fill([0, 0, 0, 0]),
    ...Array(20).fill([0, 0, 0, 220]),
  ]);
  assert.equal(analyzeImagePixels(transFormula, 10, 10), "formula-transparent");

  const whiteFormula = makePixelBuffer([
    ...Array(85).fill([255, 255, 255, 255]),
    ...Array(15).fill([0, 0, 0, 255]),
  ]);
  assert.equal(analyzeImagePixels(whiteFormula, 10, 10), "formula-white");

  const colorfulPhoto = makePixelBuffer([
    ...Array(60).fill([30, 120, 220, 255]),
    ...Array(40).fill([230, 95, 45, 255]),
  ]);
  assert.equal(analyzeImagePixels(colorfulPhoto, 10, 10), "ordinary");

  const bwPhoto = makePixelBuffer([
    ...Array(50).fill([140, 140, 140, 255]),
    ...Array(30).fill([90, 90, 90, 255]),
    ...Array(20).fill([210, 210, 210, 255]),
  ]);
  assert.equal(analyzeImagePixels(bwPhoto, 10, 10), "ordinary");
});

test("classifies formula images and excludes ordinary photos, avatars, and logos", () => {
  const texFormula = createMockImg({
    className: "tex-formula",
    src: "https://espresso.codeforces.com/72f1942c84baf5bc0bba9b950b1605216412984e.png",
  });
  assert.equal(classifyMathImage(texFormula), "formula");
  applyMathImageClass(texFormula);
  assert.equal(texFormula.classList.contains(FORMULA_IMAGE_CLASS), true);
  assert.equal(texFormula.classList.contains(GRAPHICS_IMAGE_CLASS), false);

  const oldSameOriginFormula = createMockImg({
    src: "/predownloaded/old_eq.png",
    pixelKind: "formula-transparent",
  });
  assert.equal(classifyMathImage(oldSameOriginFormula), "formula-transparent");
  applyMathImageClass(oldSameOriginFormula);
  assert.equal(oldSameOriginFormula.classList.contains(FORMULA_TRANSPARENT_CLASS), true);

  const whiteBgFormula = createMockImg({
    className: "tex-formula",
    src: "/predownloaded/white_eq.png",
    pixelKind: "formula-white",
  });
  assert.equal(classifyMathImage(whiteBgFormula), "formula-white");
  applyMathImageClass(whiteBgFormula);
  assert.equal(whiteBgFormula.classList.contains(FORMULA_WHITE_CLASS), true);

  const texAltFraction = createMockImg({
    src: "/predownloaded/eq/matrix.png",
    alt: "\\sqrt{\\frac{\\alpha}{\\beta}} + \\begin{pmatrix}1&2\\end{pmatrix}",
    inStatement: true,
  });
  assert.equal(classifyMathImage(texAltFraction), "formula");

  const codecogsFormula = createMockImg({
    src: "https://latex.codecogs.com/png.latex?x%5E2+y%5E2=z%5E2",
  });
  assert.equal(classifyMathImage(codecogsFormula), "formula");

  const texGraphics = createMockImg({
    className: "tex-graphics",
    src: "https://espresso.codeforces.com/0b21dc8f0d402505d1e767724cb49fe9cbea0be5.png",
    pixelKind: "ordinary",
  });
  assert.equal(classifyMathImage(texGraphics), "graphics");
  applyMathImageClass(texGraphics);
  assert.equal(texGraphics.classList.contains(GRAPHICS_IMAGE_CLASS), true);
  assert.equal(texGraphics.classList.contains(FORMULA_IMAGE_CLASS), false);

  const ordinaryPhoto = createMockImg({
    src: "/predownloaded/screenshot_ui.png",
    alt: "Sample illustration showing boxes",
    inStatement: true,
    pixelKind: "ordinary",
  });
  assert.equal(classifyMathImage(ordinaryPhoto), "none");
  applyMathImageClass(ordinaryPhoto);
  assert.equal(ordinaryPhoto.classList.contains(FORMULA_IMAGE_CLASS), false);
  assert.equal(ordinaryPhoto.classList.contains(GRAPHICS_IMAGE_CLASS), false);

  const userAvatar = createMockImg({
    className: "avatar",
    src: "https://userpic.codeforces.org/123/avatar/abc.jpg",
  });
  assert.equal(classifyMathImage(userAvatar), "none");

  const cfLogo = createMockImg({
    src: "https://codeforces.com/images/ny-codeforces-logo.png",
    alt: "Codeforces",
    inHeader: true,
  });
  assert.equal(classifyMathImage(cfLogo), "none");
});

test("serializes concurrent saveSettings updates without losing fields", async () => {
  const storage = getDefaultStorage();
  await Promise.all([
    saveSettings({ themeMode: "light" }, storage),
    saveSettings({ floatingPanelCollapsed: false }, storage),
    saveSettings({ accentColor: "teal" }, storage),
  ]);
  const final = await saveSettings({ handle: "Benq" }, storage);
  assert.equal(final.themeMode, "light");
  assert.equal(final.floatingPanelCollapsed, false);
  assert.equal(final.accentColor, "teal");
  assert.equal(final.handle, "Benq");
});
