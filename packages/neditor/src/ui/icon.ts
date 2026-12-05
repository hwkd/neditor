/**
 * The editor's own icons, built with DOM calls rather than assigned as markup.
 *
 * Under Trusted Types (`require-trusted-types-for 'script'`) `innerHTML` takes
 * no string, and a constant icon written through it threw from
 * `createEditor`: the gutter's `+` was the first, before any block was drawn.
 * An icon is data, so it needs no policy: each element is made in the SVG
 * namespace with its attributes set one by one, which draws exactly what the
 * markup parsed to.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One SVG element: its tag, its attributes, and what it holds. */
export interface IconPart {
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children?: readonly IconPart[];
}

/** Builds `icon` in `doc`, the `<svg>` and everything in it. */
export function drawIcon(doc: Document, icon: IconPart): SVGElement {
  const element = doc.createElementNS(SVG_NS, icon.tag) as SVGElement;

  for (const [name, value] of Object.entries(icon.attributes)) {
    element.setAttribute(name, value);
  }

  for (const child of icon.children ?? []) {
    element.append(drawIcon(doc, child));
  }

  return element;
}
