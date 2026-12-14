// How a page keeps to the hub's look: the colors and the typeface are written down once, in the hub's
// tokens.css, and used everywhere by name. That is what lets a theme be another set of values for the same
// names, and what makes a screen from anywhere follow the theme a team chose.
//
// These are the rules, as functions over files already read. The hub's own pages are held to them by its
// tests, and a screen by the plugin checker, wherever the screen is kept.

/** One file a person's browser is given: a page, a stylesheet or a script. */
export interface ShownFile {
  path: string;
  text: string;
}

/** The address every page loads the hub's colors and typeface from. */
export const TOKENS_LINK = '<link rel="stylesheet" href="/_hub/tokens.css">';

/** The styles in a file: all of a stylesheet, or what a page holds between its style tags. */
export function stylesOf(file: ShownFile): string {
  if (file.path.endsWith(".css")) return file.text;
  if (file.path.endsWith(".html")) {
    return [...file.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
  }
  return "";
}

/** What each declaration sets, without the selectors, so that an id like #add is not read as a color. */
export const declarations = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/[{;]\s*([a-z-]+)\s*:\s*([^;{}]+)/g)].map((m) => ({
    what: m[1],
    value: m[2].trim(),
  }));

const WRITTEN = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const NAMED = /\b(?:white|black|red|green|blue|yellow|orange|purple|pink|gr[ae]y|silver)\b/i;

/** Every place these files hold a color of their own, where a name from the hub's file belongs. */
export function ownColors(files: ShownFile[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    for (const { what, value } of declarations(stylesOf(file))) {
      if (WRITTEN.test(value) || (NAMED.test(value) && !what.startsWith("--") && what !== "font-family")) {
        problems.push(`${file.path}: ${what}: ${value}`);
      }
    }
    // A color given to an element from a script, or written into a drawing in a page.
    const outside = file.path.endsWith(".css") ? "" : file.text.replace(/<style[^>]*>[\s\S]*?<\/style>/g, "");
    for (const m of outside.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6})\b|\b(?:rgba?|hsla?)\(/gi)) {
      problems.push(
        `${file.path}: ${outside.slice(Math.max(0, m.index - 30), m.index + 12).replace(/\s+/g, " ")}`,
      );
    }
  }
  return problems;
}

/** Every whole page among these that does not load the hub's colors, or loads them after styles of its own. */
export function unlinked(files: ShownFile[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    if (!file.path.endsWith(".html") || !/<head>/.test(file.text)) continue; // a part of a page
    const at = file.text.indexOf(TOKENS_LINK);
    if (at <= 0) {
      problems.push(`${file.path} does not link /_hub/tokens.css`);
      continue;
    }
    const other = file.text.search(/<style|<link rel="stylesheet" href="(?!\/_hub\/tokens\.css)/);
    if (other !== -1 && other < at) problems.push(`${file.path} links the colors after its own styles`);
  }
  return problems;
}

/** Every file among these that asks somewhere else for a typeface, or brings one of its own. */
export function ownTypefaces(files: ShownFile[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    if (/fonts\.(googleapis|gstatic)|@import\s+url\(\s*["']?https?:/.test(file.text)) {
      problems.push(`${file.path} asks somewhere else for a typeface`);
    }
    if (file.text.includes("@font-face")) problems.push(`${file.path} brings a typeface of its own`);
  }
  return problems;
}

/**
 * What keeps a screen from looking like the hub it is shown in: a color of its own, a page that does not
 * load the hub's, or a typeface from elsewhere. Nothing when it follows the theme a team chose.
 */
export function screenLook(files: ShownFile[]): string[] {
  const colors = ownColors(files);
  return [
    ...unlinked(files),
    ...(colors.length
      ? [
        `it holds ${colors.length === 1 ? "a color" : "colors"} of its own, where a name from the hub's ` +
        `tokens.css belongs, as var(--accent). For a shade between two, mix them with color-mix(): ` +
        colors.slice(0, 6).join("; ") + (colors.length > 6 ? `; and ${colors.length - 6} more` : ""),
      ]
      : []),
    ...ownTypefaces(files),
  ];
}
