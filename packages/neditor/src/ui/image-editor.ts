import type { NEditorLabels } from '../labels.ts';
import { formatLabel } from '../labels.ts';
import { nextId } from '../util/ids.ts';
import type { PortalTheme } from './portal.ts';
import type { AnchorPin } from './portal.ts';
import { createPortal, holdsFocus, positionPortal } from './portal.ts';

/**
 * The image source popover.
 *
 * Takes focus, like the link editor, so the editor remembers which block opened
 * it. Alt text sits beside the URL rather than in a separate step: an image
 * without it is invisible to a screen reader, and a caption is not a substitute.
 */

export interface ImageEditorValue {
  readonly src: string;
  readonly alt: string;
  /** A percentage of the column; null is the picture's own size. */
  readonly width: number | null;
}

export interface ImageEditorHooks {
  /** The editor reads `typed`, an empty `src` included: only it knows of an upload. */
  onApply(): void;
  onRemove(): void;
  onCancel(): void;
  /** A press on the width list, whose release the browser may keep to itself. */
  onListPress(): void;
  /** A file was chosen to upload. Left out, the dialog has no file button. */
  onUpload?(file: File): void;
}

/**
 * As `draft` reads the fields back, so that a field nobody typed in equals it:
 * a text input takes the line breaks out of its value.
 */
const asShown = ({ src, alt, width }: ImageEditorValue): ImageEditorValue => ({
  src: src.replace(/[\r\n]/g, '').trim(),
  alt: alt.replace(/[\r\n]/g, '').trim(),
  width,
});

/** The widths the dialog offers, beside the picture's own and the one it has. */
const WIDTHS = [25, 50, 75, 100];

export class ImageEditor {
  readonly #element: HTMLElement;
  readonly #src: HTMLInputElement;
  /** The visible message, and the URL field's description while it applies. */
  readonly #error: HTMLElement;
  /** The live region, which speaks a rejection focus would not. */
  readonly #alert: HTMLElement;
  /** The rejection's wording, written into the alert each time it fires. */
  readonly #message: string;
  readonly #alt: HTMLInputElement;
  readonly #width: HTMLSelectElement;
  /**
   * In the page only while the dialog is open. A `<select>` anywhere after the
   * editor, hidden or not, changes where Chromium's Tab goes once nothing
   * tabbable is left: to `<body>`, out of a modal dialog the editor is in.
   */
  readonly #widthField: HTMLElement;
  readonly #row: HTMLElement;
  readonly #uploadButton: HTMLButtonElement | null = null;
  readonly #labels: NEditorLabels;
  readonly #removeButton: HTMLButtonElement;
  readonly #hooks: ImageEditorHooks;

  #open = false;
  #pin: AnchorPin | null = null;
  /** What the block held when the fields were last filled from it (`typed`). */
  #shown: ImageEditorValue = { src: '', alt: '', width: null };

  constructor(doc: Document, hooks: ImageEditorHooks, labels: NEditorLabels) {
    this.#hooks = hooks;
    this.#labels = labels;
    this.#element = createPortal(doc, 'neditor-image-editor', {
      keepFocus: false,
      onEscape: () => {
        this.#hooks.onCancel();
      },
    });
    this.#element.setAttribute('role', 'dialog');
    this.#element.setAttribute('aria-label', labels.imageEdit);

    this.#src = this.#createInput(doc, labels.imageUrlPlaceholder, labels.imageUrl);
    // A URL is LTR whatever the prose around it is: under dir="rtl" the bidi
    // algorithm showed `/sample.png` as `sample.png/`. Only while the field
    // holds one, though -- the placeholder is prose, as in the link editor.
    // The alt text is prose in the reader's language, so it always inherits.
    // And a correction in progress is no longer the rejected value; see the
    // link editor.
    this.#src.addEventListener('input', () => {
      this.#syncDirection();
      this.#clearInvalid();
    });
    this.#alt = this.#createInput(doc, labels.imageAltPlaceholder, labels.imageAlt);

    // Its name is beside it in words: a list of percentages says nothing of
    // what they are of.
    this.#widthField = doc.createElement('label');
    this.#widthField.className = 'neditor-image-editor__field';
    this.#width = doc.createElement('select');
    this.#width.className = 'neditor-image-editor__select';
    this.#width.addEventListener('keydown', (event) => {
      // Escape bubbles on to the portal, which closes the dialog.
      if (event.key !== 'Escape') {
        event.stopPropagation();
      }
    });
    this.#width.addEventListener('pointerdown', () => {
      this.#hooks.onListPress();
    });
    this.#widthField.append(labels.imageWidth, this.#width);

    const actions = doc.createElement('div');
    actions.className = 'neditor-image-editor__actions';

    const apply = doc.createElement('button');
    apply.type = 'button';
    apply.className = 'neditor-link-editor__button';
    apply.textContent = labels.apply;
    apply.addEventListener('click', () => {
      this.#apply();
    });

    this.#removeButton = doc.createElement('button');
    this.#removeButton.type = 'button';
    this.#removeButton.className =
      'neditor-link-editor__button neditor-link-editor__button--remove';
    this.#removeButton.textContent = labels.remove;
    this.#removeButton.addEventListener('click', () => {
      this.#hooks.onRemove();
    });

    actions.append(apply, this.#removeButton);

    if (hooks.onUpload) {
      this.#uploadButton = doc.createElement('button');
      this.#addUpload(actions, this.#uploadButton);
    }

    // Named rather than colour-only, wired to the field only while it
    // applies, and spoken once per rejection by a separate, visually hidden
    // alert -- for the reasons given in the link editor, which has the same
    // error.
    this.#message = labels.invalidUrl;
    this.#error = doc.createElement('p');
    this.#error.className = 'neditor-image-editor__error';
    this.#error.id = `neditor-image-error-${nextId('image-error')}`;
    this.#error.hidden = true;
    this.#alert = doc.createElement('div');
    this.#alert.className = 'neditor-live-region';
    this.#alert.setAttribute('role', 'alert');

    this.#row = doc.createElement('div');
    this.#row.className = 'neditor-image-editor__row';
    this.#row.append(this.#alt);
    this.#element.append(this.#src, this.#row, this.#error, actions, this.#alert);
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

  /** `typed` is what was typed in an earlier opening and is in no document yet. */
  open(
    anchor: DOMRect,
    value: ImageEditorValue,
    pin: AnchorPin | null = null,
    typed: Partial<ImageEditorValue> = {},
  ): void {
    this.#pin = pin;
    this.#element.hidden = false;
    this.#open = true;
    this.#shown = asShown(value);
    this.#src.value = typed.src ?? value.src;
    this.#syncDirection();
    this.#clearInvalid();
    this.#alt.value = typed.alt ?? value.alt;
    this.#offerWidths(typed.width === undefined ? value.width : typed.width);
    this.#row.append(this.#widthField);
    this.#removeButton.hidden = value.src.length === 0;

    positionPortal(this.#element, anchor, { prefer: 'below' });
    this.#src.focus();
    this.#src.select();
  }

  close(): void {
    if (!this.#open) {
      return;
    }

    this.#open = false;
    this.#pin = null;
    this.#element.hidden = true;
    this.#widthField.remove();
  }

  /**
   * The block changed under the open dialog: shows what it holds now in every
   * field that is empty or that nobody typed in. Focus and what the reader has
   * typed stay, a URL of their own included.
   */
  show(value: ImageEditorValue): void {
    const { src, alt, width } = this.typed;

    if (!src) {
      this.#src.value = value.src;
      this.#syncDirection();
    }

    if (!alt) {
      this.#alt.value = value.alt;
    }

    if (width === undefined) {
      this.#offerWidths(value.width);
    }

    this.#shown = asShown(value);
    this.#removeButton.hidden = value.src.length === 0;
  }

  /** Anchors the open dialog to another element: its own went with a render. */
  pinTo(pin: AnchorPin): void {
    this.#pin = pin;
  }

  /** The fields that differ from what the dialog showed there: what was typed. */
  get typed(): Partial<ImageEditorValue> {
    const { src, alt, width } = this.draft;

    return {
      ...(src === this.#shown.src ? {} : { src }),
      ...(alt === this.#shown.alt ? {} : { alt }),
      ...(width === this.#shown.width ? {} : { width }),
    };
  }

  /** The fields as they stand, applied or not. */
  get draft(): ImageEditorValue {
    return {
      src: this.#src.value.trim(),
      alt: this.#alt.value.trim(),
      width: this.#width.value === '' ? null : Number(this.#width.value),
    };
  }

  /**
   * Says a file is on its way, or that none is. The button is not `disabled`:
   * that would drop the focus it holds onto the page.
   */
  setUploading(uploading: boolean): void {
    const button = this.#uploadButton;

    if (!button) {
      return;
    }

    button.textContent = uploading ? this.#labels.imageUploading : this.#labels.imageUpload;

    if (uploading) {
      button.setAttribute('aria-disabled', 'true');
      this.#clearInvalid();
    } else {
      button.removeAttribute('aria-disabled');
    }
  }

  /** Says in the dialog, and aloud, that the file could not be uploaded. */
  markUploadFailed(): void {
    this.#clearInvalid();
    this.#error.hidden = false;
    this.#error.textContent = this.#labels.imageUploadFailed;
    this.#alert.textContent = this.#labels.imageUploadFailed;
  }

  /** Flags the URL as unusable and keeps the popover open for a correction. */
  markInvalid(): void {
    // Asked before focus moves, as in the link editor: only a rejection made
    // from inside the URL field needs the alert. From Apply or the alt field,
    // focus arrives in the URL field and its new description says it.
    const announce = holdsFocus(this.#src);

    this.#src.dataset.invalid = 'true';
    this.#src.setAttribute('aria-invalid', 'true');
    this.#src.setAttribute('aria-describedby', this.#error.id);
    this.#error.hidden = false;
    this.#error.textContent = this.#message;
    // Written again on every rejection that needs it: a live region speaks
    // when its content changes, and a second bad URL in a row would otherwise
    // leave the same words standing and say nothing.
    this.#alert.textContent = announce ? this.#message : '';
    this.#src.focus();
    this.#src.select();
  }

  /** LTR while there is a URL to lay out, for the reason the link editor gives. */
  #syncDirection(): void {
    this.#src.dir = this.#src.value ? 'ltr' : '';
  }

  /** So a corrected value stops being announced as the rejected one. */
  #clearInvalid(): void {
    delete this.#src.dataset.invalid;
    this.#src.removeAttribute('aria-invalid');
    this.#src.removeAttribute('aria-describedby');
    this.#error.hidden = true;
    this.#error.textContent = '';
    this.#alert.textContent = '';
  }

  /** True while the user is in the dialog: one of its inputs or buttons. */
  get hasFocus(): boolean {
    return this.#open && holdsFocus(this.#element);
  }

  /**
   * Places the dialog against wherever its anchor has moved to. False when it
   * was opened without a pin or the anchor has left the page, so there is
   * nothing left to place it against.
   */
  reposition(): boolean {
    const anchor = this.#open ? this.#pin?.() : null;

    if (!anchor) {
      return false;
    }

    positionPortal(this.#element, anchor, { prefer: 'below' });
    return true;
  }

  contains(node: Node | null): boolean {
    return node !== null && this.#element.contains(node);
  }

  destroy(): void {
    this.#element.remove();
  }

  /** The file button and the picker it opens, which is never shown itself. */
  #addUpload(actions: HTMLElement, button: HTMLButtonElement): void {
    const doc = actions.ownerDocument;
    const picker = doc.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.hidden = true;
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];

      // So that the same file can be chosen again after a failure.
      picker.value = '';

      if (file) {
        this.#hooks.onUpload?.(file);
      }
    });

    button.type = 'button';
    button.className = 'neditor-link-editor__button neditor-image-editor__upload';
    button.textContent = this.#labels.imageUpload;
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') !== 'true') {
        picker.click();
      }
    });

    actions.append(button, picker);
  }

  /** Lists the widths, with the image's own among them where it has another. */
  #offerWidths(width: number | null): void {
    const doc = this.#element.ownerDocument;
    const widths = width === null || WIDTHS.includes(width) ? WIDTHS : [...WIDTHS, width];

    this.#width.replaceChildren();

    for (const value of [null, ...[...widths].sort((a, b) => a - b)]) {
      const option = doc.createElement('option');
      option.value = value === null ? '' : String(value);
      option.textContent =
        value === null
          ? this.#labels.imageWidthOwn
          : formatLabel(this.#labels.imageWidthPercent, { percent: value });
      this.#width.append(option);
    }

    this.#width.value = width === null ? '' : String(width);
  }

  #createInput(doc: Document, placeholder: string, label: string): HTMLInputElement {
    const input = doc.createElement('input');
    input.type = 'text';
    input.className = 'neditor-image-editor__input';
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', label);
    input.addEventListener('keydown', (event) => {
      // The editor's own key handling must not see these.
      event.stopPropagation();

      if (event.key === 'Enter') {
        event.preventDefault();
        this.#apply();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.#hooks.onCancel();
      }
    });

    return input;
  }

  #apply(): void {
    this.#hooks.onApply();
  }
}
