import type { NEditorLabels } from '../labels.ts';
import type { Mark } from '../model/rich-text.ts';
import { isApplePlatform } from '../util/dom.ts';
import type { IconPart } from './icon.ts';
import { drawIcon } from './icon.ts';
import type { PortalTheme } from './portal.ts';
import { createPortal, positionPortal } from './portal.ts';

/**
 * The selection toolbar.
 *
 * Appears over a non-empty selection and reflects the marks that span the whole
 * selection, so a half-bold range shows Bold as inactive and clicking it bolds
 * the remainder — matching {@link richToggleMark}.
 */

export interface ToolbarState {
  readonly marks: readonly Mark[];
  readonly link: string | null;
}

export interface FormatToolbarHooks {
  onToggleMark(mark: Mark): void;
  onEditLink(): void;
  /** Turns the selection into an inline equation -- the way in without a keyboard. */
  onEditMath(): void;
}

interface ToolbarButton {
  readonly mark: Mark;
  readonly glyph: string;
  readonly shortcut?: string;
  /** Only while the selection has the mark: the way to take it off again. */
  readonly whenActive?: boolean;
}

const BUTTONS: readonly ToolbarButton[] = [
  { mark: 'bold', glyph: 'B', shortcut: 'Mod+B' },
  { mark: 'italic', glyph: 'I', shortcut: 'Mod+I' },
  { mark: 'underline', glyph: 'U', shortcut: 'Mod+U' },
  { mark: 'strikethrough', glyph: 'S', shortcut: 'Mod+Shift+X' },
  { mark: 'code', glyph: '</>', shortcut: 'Mod+E' },
  // Marks a paste brings in. Nothing types one, so a toolbar with three more
  // buttons for them on every selection would be paying for the rare case.
  { mark: 'subscript', glyph: 'x\u2082', whenActive: true },
  { mark: 'superscript', glyph: 'x\u00B2', whenActive: true },
  { mark: 'highlight', glyph: 'H', whenActive: true },
];

const WHEN_ACTIVE: ReadonlySet<Mark> = new Set(
  BUTTONS.filter((button) => button.whenActive).map((button) => button.mark),
);

const LINK_ICON: IconPart = {
  tag: 'svg',
  attributes: {
    viewBox: '0 0 16 16',
    width: '14',
    height: '14',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
  },
  children: [
    {
      tag: 'path',
      attributes: { d: 'M6.5 9.5a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54l-.7.7' },
    },
    {
      tag: 'path',
      attributes: { d: 'M9.5 6.5a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l.7-.7' },
    },
  ],
};

/**
 * Apple's modifier symbols, in the order the system's own menus write them
 * (Control, Option, Shift, Command; only the two used here).
 */
const APPLE_MODIFIERS: ReadonlyArray<readonly [string, string]> = [
  ['Shift', '⇧'],
  ['Mod', '⌘'],
];

/**
 * Writes a shortcut as the reader's platform does: on Apple platforms the
 * modifier symbols run together before the key, Shift before Command; elsewhere
 * the names on the keys, joined by "+". Dropping the "+" alone made the first
 * "⌘ShiftX", an English key name run into its neighbours.
 */
function shortcutLabel(shortcut: string, doc: Document): string {
  const keys = shortcut.split('+');

  // The editor's own rule for what `Mod` is, so a tooltip names the key that works.
  if (!isApplePlatform(doc.defaultView)) {
    return keys.map((key) => (key === 'Mod' ? 'Ctrl' : key)).join('+');
  }

  const symbols = APPLE_MODIFIERS.filter(([name]) => keys.includes(name)).map(([, sign]) => sign);

  return `${symbols.join('')}${keys.at(-1) ?? ''}`;
}

export class FormatToolbar {
  readonly #element: HTMLElement;
  readonly #hooks: FormatToolbarHooks;
  readonly #markButtons = new Map<Mark, HTMLButtonElement>();
  readonly #linkButton: HTMLButtonElement;

  #open = false;

  constructor(doc: Document, hooks: FormatToolbarHooks, labels: NEditorLabels) {
    this.#hooks = hooks;
    this.#element = createPortal(doc, 'neditor-toolbar');
    this.#element.setAttribute('role', 'toolbar');
    this.#element.setAttribute('aria-label', labels.formatToolbar);

    for (const button of BUTTONS) {
      const node = doc.createElement('button');
      node.type = 'button';
      node.className = 'neditor-toolbar__button';
      node.dataset.mark = button.mark;
      node.textContent = button.glyph;
      node.tabIndex = -1;
      node.setAttribute('aria-pressed', 'false');
      const name = labels[button.mark];
      node.title = button.shortcut ? `${name} (${shortcutLabel(button.shortcut, doc)})` : name;
      node.hidden = button.whenActive === true;
      node.setAttribute('aria-label', name);

      node.addEventListener('click', () => {
        this.#hooks.onToggleMark(button.mark);
      });

      this.#markButtons.set(button.mark, node);
      this.#element.append(node);
    }

    const separator = doc.createElement('div');
    separator.className = 'neditor-toolbar__separator';
    separator.setAttribute('aria-hidden', 'true');
    this.#element.append(separator);

    this.#linkButton = doc.createElement('button');
    this.#linkButton.type = 'button';
    this.#linkButton.className = 'neditor-toolbar__button neditor-toolbar__button--link';
    // Built, not parsed: see `ui/icon.ts`.
    this.#linkButton.append(drawIcon(doc, LINK_ICON));
    this.#linkButton.tabIndex = -1;
    this.#linkButton.title = `${labels.link} (${shortcutLabel('Mod+K', doc)})`;
    this.#linkButton.setAttribute('aria-label', labels.link);
    this.#linkButton.addEventListener('click', () => {
      this.#hooks.onEditLink();
    });

    // Mod+Shift+E and `$…$` both need a keyboard; on a touch screen this is
    // the only way to make the selection a formula.
    const mathButton = doc.createElement('button');
    mathButton.type = 'button';
    mathButton.className = 'neditor-toolbar__button neditor-toolbar__button--math';
    mathButton.textContent = '\u2211';
    mathButton.tabIndex = -1;
    mathButton.title = `${labels.inlineMath} (${shortcutLabel('Mod+Shift+E', doc)})`;
    mathButton.setAttribute('aria-label', labels.inlineMath);
    mathButton.addEventListener('click', () => {
      this.#hooks.onEditMath();
    });

    this.#element.append(this.#linkButton, mathButton);
  }

  get element(): HTMLElement {
    return this.#element;
  }

  get isOpen(): boolean {
    return this.#open;
  }

  setTheme(theme: PortalTheme): void {
    this.#element.dataset.neditorTheme = theme;
  }

  show(anchor: DOMRect, state: ToolbarState): void {
    this.#element.hidden = false;
    this.#open = true;
    this.update(state);
    // Unhidden first, so the real width is known before placement.
    positionPortal(this.#element, anchor, { prefer: 'above' });
  }

  update(state: ToolbarState): void {
    for (const [mark, button] of this.#markButtons) {
      const active = state.marks.includes(mark);
      button.setAttribute('aria-pressed', String(active));
      button.dataset.active = String(active);
      button.hidden = WHEN_ACTIVE.has(mark) && !active;
    }

    const linked = state.link !== null;
    this.#linkButton.dataset.active = String(linked);
    this.#linkButton.setAttribute('aria-pressed', String(linked));
  }

  hide(): void {
    if (!this.#open) {
      return;
    }

    this.#open = false;
    this.#element.hidden = true;
  }

  destroy(): void {
    this.#element.remove();
  }
}
