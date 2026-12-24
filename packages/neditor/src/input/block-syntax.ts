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

/**
 * A key, captured unless it is quoted: a word in any script, or up to three
 * (`date created`, as Obsidian's linter writes one). More is a sentence, and
 * `1. Name: …` a list.
 */
const FRONT_MATTER_KEY =
  /^(?:"[^"]*"|'[^']*'|((?!\d+[.)] )[\p{L}\p{N}_$@/.<][^\s:]*(?: [^\s:]+){0,2}))[ \t]*:(?:[ \t]|$)/u;
/** What else a line of YAML at the margin starts with: a comment, a list item, a closing bracket. */
const FRONT_MATTER_LINE = /^(?:[ \t#}\]]|-(?:[ \t]|$))/;

/**
 * The index of the line that closes the YAML front matter `lines` open with,
 * or -1 where they open with none.
 *
 * `---` alone, a `key:` on the very next line, and a later `---` or `...`,
 * with nothing between them that is not YAML's own shape. A document that
 * merely starts with a divider has prose under it, or a blank line, which is
 * what the writer always puts there; and notes between two dividers, whose
 * `Next steps: …` could be a key, have a blank line somewhere, which metadata
 * with a key of several words may not. (So does one whose metadata opens with a
 * `# comment`: that is a heading under a divider.)
 */
export function frontMatterEnd(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== '---') {
    return -1;
  }

  let spaced = false;
  let blank = false;

  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    const end = line.trimEnd();
    const key = FRONT_MATTER_KEY.exec(line);

    if (index > 1 && (end === '---' || end === '...')) {
      return index;
    }

    if (key === null && (index === 1 || (end !== '' && !FRONT_MATTER_LINE.test(line)))) {
      return -1;
    }

    spaced ||= key?.[1]?.includes(' ') === true;
    blank ||= end === '';

    if (spaced && blank) {
      return -1;
    }
  }

  return -1;
}

/** The most lines a `\[ … \]` equation is looked for over. */
const DISPLAY_LINES = 200;

/**
 * Whether what stands between delimiters that prose uses too is TeX: it holds
 * a command or a braced index, or one of `weak`, and then stands apart from
 * both delimiters (` PV = nRT `, but not the ` = cheap, ` of a price list) or
 * holds no plain word. Earlier versions wrote a paragraph wholly in brackets as
 * `\[…\]`, so `[level=info]`, the footnote `[^1]` and `[C:\Users]` (its
 * backslash doubled) are in stored Markdown, and stay the text they were.
 */
export function looksLikeTex(tex: string, weak: RegExp): boolean {
  const body = tex.replace(/\\\\/g, ' ');

  if (/\\[A-Za-z]|(?<!\\)_\{/.test(body)) {
    return true;
  }

  return (
    weak.test(body) &&
    (/^\s/.test(body) && /\s$/.test(body)
      ? !/^\s*=/.test(body)
      : !/\p{L}{3}|^\^[\p{L}\p{N}]*$/u.test(body))
  );
}

/** Where the first `\[` or `\]` of `text` stands, its backslash not itself escaped; -1 for none. */
function displayBracket(text: string): number {
  for (let at = text.indexOf('\\'); at !== -1; at = text.indexOf('\\', at + 2)) {
    if (text[at + 1] === '[' || text[at + 1] === ']') {
      return at;
    }
  }

  return -1;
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

    const bracket = displayBracket(text);
    const open = end > at && tex[0]!.trim() === '';

    // After text on the bracket's own line, a lone backslash at the end is
    // Markdown's line break. After a bracket alone on its line, all is TeX up
    // to the next at a line's end (`\text{see \[1\]}`).
    if (
      open
        ? bracket === -1 || bracket !== text.length - 2 || text.endsWith('[')
        : bracket === -1 && !/(?<!\\)(?:\\\\)*\\$/.test(text)
    ) {
      tex.push(line);
      continue;
    }

    // Brackets that are no pair around the whole of it are escaped ones:
    // `\[1\] Smith, a=b \[PDF\]`.
    if (bracket === -1 || bracket !== text.length - 2 || text.endsWith('[')) {
      return null;
    }

    const last = text.slice(0, -2);
    const alone = open && last.trim() === '';
    tex.push(last);

    const body = tex.filter((part, index) => part.trim() !== '' || (index > 0 && index < end - at));

    return body.length > 0 && (alone || looksLikeTex(tex.join('\n'), /[=^]/))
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
 * as Obsidian draws it: read as an icon, `[!recipe]` left an "r". What follows
 * a `|` is Obsidian's metadata, not the type.
 */
export function calloutIconOf(label: string): string | undefined {
  const type = label.split('|', 1)[0]!.trim();

  return (
    ICON_OF.get(type.toLowerCase()) ??
    (/^[A-Za-z][\w-]+$/.test(type) ? CALLOUT_TYPES[0]![0] : undefined)
  );
}

/** The callout type an icon stands for, or undefined for any other icon. */
export function calloutTypeOf(icon: string): string | undefined {
  return NAME_OF.get(icon);
}
