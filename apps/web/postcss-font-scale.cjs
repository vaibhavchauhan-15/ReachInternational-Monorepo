/**
 * PostCSS 8 plugin that ensures static `font-size` declarations (including Tailwind
 * arbitrary utilities such as `text-[13px]`, `sm:text-[28px]`, `text-[1.7rem]`,
 * `text-[clamp(...)]`, `placeholder:text-[13px]`) and explicit pixel `line-height`
 * utilities (`leading-[40px]`) scale proportionally via `var(--font-scale, 1)`.
 */

const SKIP_VALUE_KEYWORDS = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
  "normal",
  "none",
  "auto",
  "medium",
  "small",
  "large",
  "smaller",
  "larger",
  "x-small",
  "xx-small",
  "x-large",
  "xx-large",
  "xxx-large",
]);

function isInsideSkippedAtRule(node) {
  let current = node.parent;
  while (current) {
    if (current.type === "atrule") {
      if (current.name === "media" && /\bprint\b/i.test(current.params)) {
        return true;
      }
      if (/keyframes$/i.test(current.name)) {
        return true;
      }
    }
    current = current.parent;
  }
  return false;
}

function shouldScaleFontSizeValue(rawValue) {
  const val = rawValue.trim();
  if (!val) return false;
  if (SKIP_VALUE_KEYWORDS.has(val.toLowerCase())) return false;
  if (/^0+(?:\.0+)?(?:[a-z%]+)?$/i.test(val)) return false;

  // Skip declarations already wired to dynamic typography variables or non-text brand logo sizing
  if (
    val.includes("--font-scale") ||
    val.includes("--text-scale-") ||
    val.includes("--text-") ||
    val.includes("--logoloop-logoHeight")
  ) {
    return false;
  }

  // Skip parent-relative `%` and `em` units (not `rem`) to avoid double-scaling children
  if (/%/.test(val) || /(?:^|[\s(,+\-*/])(?:\d+(?:\.\d+)?|\.\d+)em\b/i.test(val)) {
    return false;
  }

  return /(?:px|rem|vw|vh|vmin|vmax|pt|clamp\(|min\(|max\(|calc\()/i.test(val);
}

function shouldScaleLineHeightDecl(decl) {
  const parent = decl.parent;
  if (!parent || parent.type !== "rule") return false;
  const selector = parent.selector || "";
  if (!selector.includes("leading-\\[")) return false;
  const val = decl.value.trim();
  if (!val || val.includes("--font-scale") || val.includes("--text-")) return false;
  return /\dpx\b/i.test(val);
}

function wrapWithFontScale(val) {
  return `calc((${val.trim()}) * var(--font-scale, 1))`;
}

module.exports = () => ({
  postcssPlugin: "reach-font-scale",
  Declaration: {
    "font-size"(decl) {
      if (isInsideSkippedAtRule(decl)) return;
      if (!shouldScaleFontSizeValue(decl.value)) return;
      decl.value = wrapWithFontScale(decl.value);
    },
    "line-height"(decl) {
      if (isInsideSkippedAtRule(decl)) return;
      if (!shouldScaleLineHeightDecl(decl)) return;
      decl.value = wrapWithFontScale(decl.value);
    },
    "--tw-leading"(decl) {
      if (isInsideSkippedAtRule(decl)) return;
      if (!shouldScaleLineHeightDecl(decl)) return;
      decl.value = wrapWithFontScale(decl.value);
    },
  },
});

module.exports.postcss = true;
