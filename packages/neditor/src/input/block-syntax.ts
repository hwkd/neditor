/**
 * Block syntax the Markdown reader and writer both have to know.
 *
 * Each of these is a shape the reader takes for something else than the text
 * it holds: front matter, a LaTeX display equation, a named callout. The
 * writer asks the same functions before it writes text that could be read as
 * one, so the two cannot disagree. Nothing here imports the model, which
 * imports this.
 */

/**
 * The language a front matter block is kept under. Its own name rather than
 * `yaml`: a post that merely opens with a YAML snippet is not front matter,
 * and written as one it would become the post's metadata.
 */
export const FRONT_MATTER_LANGUAGE = 'frontmatter';

const FRONT_MATTER_KEY = /^(?:[A-Za-z_][\w.-]*|"[^"\n]*"|'[^'\n]*')[ \t]*:(?:[ \t]|$)/;
/** What else a line of YAML at the margin starts with: a comment, a list item, a closing bracket. */
const FRONT_MATTER_LINE = /^(?:[ \t#}\]]|-(?:[ \t]|$))/;

/**
 * The index of the line that closes the YAML front matter `lines` open with,
 * or -1 where they open with none.
 *
 * `---` alone, a `key:` on the very next line, and a later `---` or `...`,
 * with nothing between them that is not YAML's own shape. A document that
 * merely starts with a divider has prose under it, or a blank line, which is
 * what the writer always puts there.
 */
export function frontMatterEnd(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== '---' || !FRONT_MATTER_KEY.test(lines[1] ?? '')) {
    return -1;
  }

  for (let index = 2; index < lines.length; index += 1) {
    const line = lines[index]!;
    const end = line.trimEnd();

    if (end === '---' || end === '...') {
      return index;
    }

    if (end !== '' && !FRONT_MATTER_KEY.test(line) && !FRONT_MATTER_LINE.test(line)) {
      return -1;
    }
  }

  return -1;
}

/** The most lines a `\[ … \]` equation is looked for over. */
const DISPLAY_LINES = 200;
/** What says a bracketed line is TeX: a command, a power, a braced index, an equals sign. */
const DISPLAY_SIGNAL = /\\[A-Za-z]|\^|_\{|=/;

/** Whether `text` ends in `\]`, its backslash not itself escaped. */
function closesDisplay(text: string): boolean {
  if (!text.endsWith('\\]')) {
    return false;
  }

  let slashes = 0;

  while (text.charCodeAt(text.length - 2 - slashes) === 92) {
    slashes += 1;
  }

  return slashes % 2 === 1;
}

/**
 * The LaTeX display equation, `\[ … \]`, that starts on line `at`: its TeX
 * and the line it ends on; null where there is none.
 *
 * ChatGPT, Claude and LaTeX itself write one this way. In Markdown `\[` is an
 * escaped bracket, which is how the writer spells one, so brackets around
 * plain words stay text: the two stand alone on lines of their own with the
 * TeX directly between them, or what they enclose looks like TeX.
 */
export function displayMathAt(
  lines: readonly string[],
  at: number,
): { readonly tex: string[]; readonly end: number } | null {
  const opening = (lines[at] ?? '').trimStart();

  if (!opening.startsWith('\\[')) {
    return null;
  }

  const tex: string[] = [];

  for (let end = at; end < lines.length && end < at + DISPLAY_LINES; end += 1) {
    const line = end === at ? opening.slice(2) : lines[end]!;
    const text = line.trimEnd();

    // A blank line ends a paragraph, and an equation with it. (The opening
    // line may hold nothing but its bracket.)
    if ((text === '' && end > at) || text.trim() === '$$') {
      return null;
    }

    if (!closesDisplay(text)) {
      tex.push(line);
      continue;
    }

    const last = text.slice(0, -2);
    const alone = end > at && tex[0]!.trim() === '' && last.trim() === '';
    tex.push(last);

    const body = tex.filter((part, index) => part.trim() !== '' || (index > 0 && index < end - at));

    return body.length > 0 && (alone || DISPLAY_SIGNAL.test(body.join('\n')))
      ? { tex: end === at ? [last.trim()] : body, end }
      : null;
  }

  return null;
}

/**
 * The callout types GitHub and Obsidian name, with the icon each is drawn
 * with here. The first name of an icon is the one the writer uses, so an
 * alert read from GitHub goes back as the same alert.
 */
const CALLOUT_TYPES: ReadonlyArray<readonly [icon: string, ...names: string[]]> = [
  ['\u2139\uFE0F', 'NOTE', 'info'],
  ['\u{1F4A1}', 'TIP', 'hint'],
  ['\u2757', 'IMPORTANT'],
  ['\u26A0\uFE0F', 'WARNING', 'attention'],
  ['\u{1F6D1}', 'CAUTION'],
  ['\u{1F4CB}', 'abstract', 'summary', 'tldr'],
  ['\u2611\uFE0F', 'todo'],
  ['\u2705', 'success', 'check', 'done'],
  ['\u2753', 'question', 'help', 'faq'],
  ['\u274C', 'failure', 'fail', 'missing'],
  ['\u26D4', 'danger', 'error'],
  ['\u{1F41B}', 'bug'],
  ['\u{1F4DD}', 'example'],
  ['\u{1F4AC}', 'quote', 'cite'],
];

const ICON_OF = new Map(
  CALLOUT_TYPES.flatMap(([icon, ...names]) =>
    names.map((name) => [name.toLowerCase(), icon] as const),
  ),
);
const NAME_OF = new Map(CALLOUT_TYPES.map(([icon, name]) => [icon, name!] as const));

/**
 * The icon of the callout type `label` names, in any case; undefined where it
 * is no word, and so an icon itself. A word that is no known type is a note,
 * as Obsidian draws it: read as an icon, `[!recipe]` left an "r".
 */
export function calloutIconOf(label: string): string | undefined {
  return (
    ICON_OF.get(label.trim().toLowerCase()) ??
    (/^[A-Za-z][\w-]+$/.test(label.trim()) ? CALLOUT_TYPES[0]![0] : undefined)
  );
}

/** The callout type an icon stands for, or undefined for any other icon. */
export function calloutTypeOf(icon: string): string | undefined {
  return NAME_OF.get(icon);
}
