// Targeted Dark-Mode Mathematical Formula Image Classifier & Observer
// Identifies confirmed image-based mathematical expressions and tex-graphics figures
// without inverting profile pictures, photos, screenshots, or ordinary UI graphics.

export const FORMULA_IMAGE_CLASS = "cfn-math-formula-dark";
export const FORMULA_TRANSPARENT_CLASS = "cfn-math-formula-transparent";
export const FORMULA_WHITE_CLASS = "cfn-math-formula-white";
export const GRAPHICS_IMAGE_CLASS = "cfn-math-graphics-dark";

const ALL_MATH_CLASSES = [
  FORMULA_IMAGE_CLASS,
  FORMULA_TRANSPARENT_CLASS,
  FORMULA_WHITE_CLASS,
  GRAPHICS_IMAGE_CLASS,
];

const EXCLUDED_CLASS_RE =
  /(?:^|\s)(?:avatar|userpic|flag|title-photo|contest-logo|icon|emoji|badge)(?:\s|$)/i;

const EXCLUDED_SRC_RE =
  /(?:\/flags\/|\/userpic\/|\/icons\/|codeforces-logo|ny-codeforces-logo|telegram|favicon)/i;

const FORMULA_CLASS_RE =
  /(?:^|\s)(?:tex-formula|latex|math-tex|math-img|math-formula|math)(?:\s|$)/i;

const GRAPHICS_CLASS_RE = /(?:^|\s)tex-graphics(?:\s|$)/i;

const LATEX_RENDERER_URL_RE =
  /(?:^https?:)?\/\/(?:espresso\.codeforces\.com\/|latex\.codecogs\.com\/|quicklatex\.com\/|mathurl\.com\/|chart\.googleapis\.com\/chart\?[^#]*cht=tx|[^/]*wikimedia\.org\/api\/rest_v1\/media\/math\/render\/)/i;

const EXPLICIT_TEX_ALT_RE =
  /^\s*\$\$?[\s\S]+\$\$?\s*$|\\(?:frac|sqrt|sum|prod|int|lim|leq?|geq?|neq|approx|equiv|cdot|times|alpha|beta|gamma|delta|theta|lambda|mu|sigma|phi|psi|omega|infty|pmatrix|bmatrix|begin\{)\b/;

const analyzedLoadListeners = typeof WeakSet !== "undefined" ? new WeakSet() : null;

function getClassString(img) {
  if (!img) return "";
  if (typeof img.className === "string") return img.className;
  if (img.getAttribute) return img.getAttribute("class") || "";
  return "";
}

function getAttr(img, name) {
  if (!img) return "";
  if (typeof img.getAttribute === "function") return img.getAttribute(name) || "";
  return typeof img[name] === "string" ? img[name] : "";
}

function isInsideElement(el, selector) {
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest(selector));
}

function canInspectPixelsSameOrigin(img, src) {
  if (!img || typeof document === "undefined" || !img.complete || !(img.naturalWidth > 0 && img.naturalHeight > 0)) {
    return false;
  }
  if (!src) return false;
  if (src.startsWith("data:image/")) return true;
  if (typeof window === "undefined" || !window.location) return false;
  try {
    const resolved = new URL(src, window.location.href);
    return resolved.origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Inspects decoded pixels of a same-origin image using a small offscreen canvas.
 * Pure helper when given synthetic pixel buffers; returns background/ink profile or null on taint.
 */
export function analyzeImagePixels(data, width, height) {
  if (!data || !width || !height) return null;
  const total = Math.floor(data.length / 4);
  if (total === 0) return null;

  let transparentCount = 0;
  let opaqueWhiteCount = 0;
  let darkInkCount = 0;
  let midtoneGrayCount = 0;
  let colorfulCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];

    if (a < 24) {
      transparentCount += 1;
      continue;
    }

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    if (chroma > 28) {
      colorfulCount += 1;
    } else if (luma > 232 && a > 200) {
      opaqueWhiteCount += 1;
    } else if (luma < 95 && a > 60) {
      darkInkCount += 1;
    } else if (a > 180) {
      midtoneGrayCount += 1;
    }
  }

  const transparentRatio = transparentCount / total;
  const opaqueWhiteRatio = opaqueWhiteCount / total;
  const darkInkRatio = darkInkCount / total;
  const midtoneRatio = midtoneGrayCount / total;
  const colorfulRatio = colorfulCount / total;

  // Transparent background + dark monochrome ink (no colorful shapes) -> transparent math formula/diagram
  if (transparentRatio >= 0.2 && darkInkRatio >= 0.005 && colorfulRatio < 0.015) {
    return "formula-transparent";
  }

  // Opaque white background + bimodal dark ink strokes (no photographic gradients or chromatic blocks)
  if (
    transparentRatio < 0.05 &&
    opaqueWhiteRatio >= 0.45 &&
    darkInkRatio >= 0.004 &&
    colorfulRatio < 0.015 &&
    midtoneRatio < 0.12
  ) {
    return "formula-white";
  }

  // Transparent diagram containing colored regions + dark strokes (preserve authentic colors on light plate)
  if (transparentRatio >= 0.15 && colorfulRatio >= 0.015 && darkInkRatio >= 0.004) {
    return "graphics";
  }

  return "ordinary";
}

function inspectSameOriginImageKind(img, src) {
  if (!canInspectPixelsSameOrigin(img, src)) return null;
  try {
    const maxDim = 96;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    return analyzeImagePixels(imgData.data, w, h);
  } catch {
    return null;
  }
}

/**
 * Classifies an image element into:
 * - `"formula-transparent"`: transparent black-ink mathematical formula/diagram
 * - `"formula-white"`: black-on-white mathematical formula image
 * - `"formula"`: confirmed LaTeX formula image (handles transparent & white-bg cleanly)
 * - `"graphics"`: tex-graphics or transparent colored diagram requiring light canvas backing
 * - `"none"`: ordinary photo, screenshot, logo, avatar, or UI graphic (do not alter)
 */
export function classifyMathImage(img) {
  if (!img) return "none";
  if (img.tagName && String(img.tagName).toUpperCase() !== "IMG") return "none";

  const cls = getClassString(img);
  const src = getAttr(img, "src");
  const alt = getAttr(img, "alt");

  // Never touch site chrome, logos, nexus UI, avatars, flags, or small icons.
  if (img.inHeader || img.inNexusUi || isInsideElement(img, "#header, .cfn-root")) {
    return "none";
  }
  if (EXCLUDED_CLASS_RE.test(cls) || (src && EXCLUDED_SRC_RE.test(src))) {
    return "none";
  }

  const pixelKind = img.pixelKind ?? inspectSameOriginImageKind(img, src);

  // If pixel analysis is available on a same-origin image, use exact bitmap evidence safely.
  if (pixelKind === "formula-transparent") {
    return "formula-transparent";
  }
  if (pixelKind === "formula-white" && (FORMULA_CLASS_RE.test(cls) || GRAPHICS_CLASS_RE.test(cls) || getAttr(img, "data-latex") || EXPLICIT_TEX_ALT_RE.test(alt) || (img.naturalHeight || 0) <= 180)) {
    return "formula-white";
  }
  if (pixelKind === "ordinary" && GRAPHICS_CLASS_RE.test(cls)) {
    // Opaque white/colored diagram (e.g. screenshot or colored chart): keep natural colors untouched.
    return "graphics";
  }
  if (pixelKind === "ordinary" && !FORMULA_CLASS_RE.test(cls) && !getAttr(img, "data-latex") && !LATEX_RENDERER_URL_RE.test(src)) {
    return "none";
  }

  // Confirmed mathematical diagrams (Polygon tex-graphics figures).
  if (GRAPHICS_CLASS_RE.test(cls)) {
    return "graphics";
  }

  // Confirmed mathematical formula images (Codeforces tex-formula & TeX renderers).
  if (FORMULA_CLASS_RE.test(cls) || getAttr(img, "data-latex")) {
    return pixelKind === "formula-white" ? "formula-white" : "formula";
  }
  if (src && LATEX_RENDERER_URL_RE.test(src)) {
    return "formula";
  }

  const inStatement =
    typeof img.inStatement === "boolean"
      ? img.inStatement
      : isInsideElement(img, ".problem-statement, .ttypography, .comments, #facebox");

  if (inStatement && alt && EXPLICIT_TEX_ALT_RE.test(alt)) {
    return "formula";
  }

  return "none";
}

function targetClassForKind(kind) {
  if (kind === "formula-transparent") return FORMULA_TRANSPARENT_CLASS;
  if (kind === "formula-white") return FORMULA_WHITE_CLASS;
  if (kind === "formula") return FORMULA_IMAGE_CLASS;
  if (kind === "graphics") return GRAPHICS_IMAGE_CLASS;
  return null;
}

/**
 * Applies or clears dedicated CF NEXUS math classes without triggering unnecessary mutations.
 */
export function applyMathImageClass(img) {
  if (!img || !img.classList) return "none";

  // If a same-origin image is still decoding, re-check once pixels finish loading.
  const src = getAttr(img, "src");
  if (
    typeof img.addEventListener === "function" &&
    !img.complete &&
    src &&
    analyzedLoadListeners &&
    !analyzedLoadListeners.has(img)
  ) {
    analyzedLoadListeners.add(img);
    img.addEventListener("load", () => applyMathImageClass(img), { once: true });
  }

  const kind = classifyMathImage(img);
  const desiredClass = targetClassForKind(kind);

  for (const cls of ALL_MATH_CLASSES) {
    if (cls === desiredClass) {
      if (!img.classList.contains(cls)) img.classList.add(cls);
    } else if (img.classList.contains(cls)) {
      img.classList.remove(cls);
    }
  }
  return kind;
}

/**
 * Scans a DOM subtree (or single img element) for formula and diagram images.
 */
export function scanMathImages(root = document) {
  if (!root) return 0;
  let updated = 0;

  if (root.nodeType === 1 && String(root.tagName).toUpperCase() === "IMG") {
    if (applyMathImageClass(root) !== "none") updated += 1;
    return updated;
  }

  if (typeof root.querySelectorAll === "function") {
    const imgs = root.querySelectorAll("img");
    for (const img of imgs) {
      if (applyMathImageClass(img) !== "none") updated += 1;
    }
  }
  return updated;
}

/**
 * Scans existing formula images and installs a focused MutationObserver for dynamic additions.
 */
export function mountMathImageEnhancer(doc = document) {
  if (!doc) return null;
  scanMathImages(doc);

  if (typeof MutationObserver === "undefined") return null;
  const target = doc.body || doc.documentElement;
  if (!target) return null;

  if (doc.__cfnMathObserver) {
    return doc.__cfnMathObserver;
  }

  const observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      if (mut.type === "childList") {
        for (const node of mut.addedNodes) {
          if (!node || node.nodeType !== 1) continue;
          if (typeof node.closest === "function" && node.closest(".cfn-root")) continue;
          scanMathImages(node);
        }
      } else if (mut.type === "attributes" && mut.target && mut.target.nodeType === 1) {
        if (String(mut.target.tagName).toUpperCase() === "IMG") {
          applyMathImageClass(mut.target);
        }
      }
    }
  });

  observer.observe(target, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src", "class", "data-latex"],
  });

  doc.__cfnMathObserver = observer;
  return observer;
}
