/**
 * @neditor/core — a framework-agnostic, block-based rich-text editor.
 *
 * ```ts
 * import { createEditor } from '@neditor/core';
 *
 * const editor = createEditor({ element: '#editor', autofocus: true });
 * editor.on('change', (doc) => localStorage.setItem('doc', JSON.stringify(doc)));
 * ```
 *
 * This entry carries the stylesheet and injects it unless told not to. A host
 * that loads `@neditor/core/styles.css` itself can import the same API from
 * `@neditor/core/unstyled` and leave the string out of its bundle.
 */

import { NEditor as Editor } from './editor.ts';
import type { NEditorOptions } from './editor.ts';
import { injectStyles } from './styles.ts';

export * from './surface.ts';
export { NEDITOR_STYLES, injectStyles } from './styles.ts';

/**
 * The editor. Mounting it injects the stylesheet into the mount's tree (and
 * the portals'), unless `injectStyles` is false.
 */
export class NEditor extends Editor {
  constructor(options: NEditorOptions) {
    super(options, injectStyles);
  }
}

/** Convenience factory. Equivalent to `new NEditor(options)`. */
export function createEditor(options: NEditorOptions): NEditor {
  return new NEditor(options);
}
