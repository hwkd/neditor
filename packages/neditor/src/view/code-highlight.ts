/**
 * Colour for code blocks, over text the editor never touches.
 *
 * A highlighter that wrapped the code in `<span>`s would rewrite the host the
 * reader is typing in on every key: the caret, an IME's composition and the
 * browser's own undo all live in those nodes, and what is read back from them
 * is the document. So the host's highlighter hands back ranges, not markup, and
 * they are drawn with the CSS Custom Highlight API: the browser paints them and
 * the DOM stays plain text. Nothing a highlighter returns can reach the
 * document, the clipboard or the page as HTML.
 *
 * Where the browser has no such API (before Chrome 105, Safari 17.2 and
 * Firefox 140) the code is drawn in one colour, as it is with no highlighter.
 */

/** One coloured stretch of a code block's text. */
export interface CodeToken {
  /** Where it starts, in UTF-16 units from the start of the code. */
  readonly start: number;
  /** Where it ends, exclusive. */
  readonly end: number;
  /**
   * What it is. `comment`, `keyword`, `string`, `number`, `function` and `type`
   * are coloured by the stylesheet; any other name of lower-case letters,
   * digits and `-` is yours to colour, as `::highlight(neditor-code-<type>)`.
   */
  readonly type: string;
}

/**
 * Finds the tokens of a code block's text. `language` is the block's own, or
 * null where it names none. Answer nothing to leave the block in one colour.
 */
export type CodeHighlighter = (
  code: string,
  context: { readonly language: string | null },
) => readonly CodeToken[] | null | undefined | void;

const TOKEN_TYPE = /^[a-z][a-z0-9-]{0,31}$/;

/** The global a window names its highlights in, where it has one. */
interface HighlightWindow {
  readonly StaticRange?: new (init: StaticRangeInit) => StaticRange;
  readonly CSS?: { readonly highlights?: Map<string, Set<AbstractRange>> };
  readonly Highlight?: new () => Set<AbstractRange>;
}

const TEXT_NODE = 3;

/**
 * The host's text as the model counts it, node by node: a `<br>` is one
 * character, except the last thing in the host, which is the filler a browser
 * needs under a trailing line break.
 */
function textNodesOf(host: Element): { node: Text; start: number; end: number }[] {
  const nodes: { node: Text; start: number; end: number }[] = [];
  let at = 0;

  const visit = (parent: Node): void => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === TEXT_NODE) {
        const { length } = node as Text;
        nodes.push({ node: node as Text, start: at, end: at + length });
        at += length;
      } else if (node.nodeName === 'BR') {
        at += 1;
      } else {
        visit(node);
      }
    }
  };

  visit(host);

  return nodes;
}

/**
 * Cuts every text node under `root` in front of each line break it holds, so
 * a code host's text is one node per line.
 *
 * Chromium matches each line of a text node against every highlight range on
 * that node, so one node holding the whole block made a paint cost its lines
 * times its tokens. A break starts its node rather than ending one: a caret
 * at the start of a line is then inside a node, never at the end of the node
 * before it. The parser reads adjacent text back as one run, so the text is
 * the same; typing is DOM-first and may join two lines' nodes again, which
 * costs only until the next render cuts them.
 */
export function cutAtLines(root: Node): void {
  const texts: Text[] = [];

  const visit = (parent: Node): void => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === TEXT_NODE) {
        texts.push(node as Text);
      } else {
        visit(node);
      }
    }
  };

  visit(root);

  for (const text of texts) {
    const { data } = text;
    let next = data.indexOf('\n', 1);

    if (next === -1) {
      continue;
    }

    // Built afresh rather than by `splitText`, which copies the rest of the
    // text at every cut.
    const doc = text.ownerDocument;
    const lines = doc.createDocumentFragment();
    let from = 0;

    while (next !== -1) {
      lines.append(doc.createTextNode(data.slice(from, next)));
      from = next;
      next = data.indexOf('\n', next + 1);
    }

    lines.append(doc.createTextNode(data.slice(from)));
    text.parentNode?.replaceChild(lines, text);
  }
}

/**
 * Paints code blocks in one window.
 *
 * `CSS.highlights` is one registry for the whole page, so every editor on it
 * adds its ranges to the same named highlights and takes away only its own.
 */
export class CodePainter {
  #registry: Map<string, Set<AbstractRange>> | null;
  readonly #Highlight: (new () => Set<AbstractRange>) | null;
  readonly #StaticRange: (new (init: StaticRangeInit) => StaticRange) | null;
  readonly #painted = new Map<Element, { name: string; range: StaticRange }[]>();

  constructor(view: Window | null) {
    const window = view as unknown as HighlightWindow | null;
    this.#Highlight = window?.Highlight ?? null;
    this.#StaticRange = window?.StaticRange ?? null;
    this.#registry = (this.#Highlight && this.#StaticRange && window?.CSS?.highlights) ?? null;
  }

  /** Whether this browser can colour code at all: if not, nothing is asked for. */
  get supported(): boolean {
    return this.#registry !== null;
  }

  /** Colours `host`'s text by `tokens`, in place of what coloured it before. */
  paint(host: Element, tokens: readonly CodeToken[]): void {
    this.clear(host);

    const registry = this.#registry;

    if (!registry || !this.#Highlight || !this.#StaticRange || tokens.length === 0) {
      return;
    }

    const nodes = textNodesOf(host);
    // In order, so one pass over the text finds every token's node. A host's
    // tokens usually are; a copy, since the array is the host's own.
    const ordered = tokens
      .filter(
        (token) =>
          token &&
          Number.isInteger(token.start) &&
          Number.isInteger(token.end) &&
          token.start >= 0 &&
          token.end > token.start &&
          TOKEN_TYPE.test(token.type),
      )
      .sort((a, b) => a.start - b.start);
    const painted: { name: string; range: StaticRange }[] = [];
    let first = 0;

    for (const token of ordered) {
      while (first < nodes.length && nodes[first]!.end <= token.start) {
        first += 1;
      }

      let last = first;

      while (last < nodes.length && nodes[last]!.end < token.end) {
        last += 1;
      }

      // A token that runs past the text has no node to end in.
      const from = nodes[first];
      const to = nodes[last];

      if (!from || !to) {
        continue;
      }

      // Static: a live range collapses when a move takes the block out of the
      // page and puts it back, which left the code in one colour, and each one
      // is updated by the browser on every change to the page, which made a
      // document's mount cost its blocks times its tokens.
      const range = new this.#StaticRange({
        startContainer: from.node,
        startOffset: Math.max(0, token.start - from.start),
        endContainer: to.node,
        endOffset: Math.max(0, token.end - to.start),
      });

      const name = `neditor-code-${token.type}`;
      let highlight = registry.get(name);

      if (!highlight) {
        highlight = new this.#Highlight();
        registry.set(name, highlight);
      }

      highlight.add(range);
      painted.push({ name, range });
    }

    if (painted.length > 0) {
      this.#painted.set(host, painted);
    }
  }

  /** Takes the colour off `host`. */
  clear(host: Element): void {
    for (const { name, range } of this.#painted.get(host) ?? []) {
      const highlight = this.#registry?.get(name);

      highlight?.delete(range);

      // An empty one left behind would be residue of an editor that is gone.
      if (highlight?.size === 0) {
        this.#registry?.delete(name);
      }
    }

    this.#painted.delete(host);
  }

  destroy(): void {
    for (const host of [...this.#painted.keys()]) {
      this.clear(host);
    }

    // A highlighter that destroys the editor is answered after this.
    this.#registry = null;
  }
}
