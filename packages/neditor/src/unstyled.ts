/**
 * `@neditor/core/unstyled` — the main entry's API without the stylesheet.
 *
 * ```ts
 * import '@neditor/core/styles.css';
 * import { createEditor } from '@neditor/core/unstyled';
 *
 * const editor = createEditor({ element: '#editor' });
 * ```
 *
 * Everything `@neditor/core` exports is here but `NEDITOR_STYLES` and
 * `injectStyles`, and the editor never injects: the host loads
 * `@neditor/core/styles.css` (or its own stylesheet) instead. That keeps the
 * stylesheet string, which `injectStyles: false` alone cannot drop, out of the
 * bundle. `injectStyles: true` throws here rather than mount an editor that
 * renders unstyled.
 */

import { NEditor as Editor } from './editor.ts';
import type { NEditorOptions } from './editor.ts';

export * from './surface.ts';

/** The editor. It injects no stylesheet: load `@neditor/core/styles.css`. */
export class NEditor extends Editor {
  constructor(options: NEditorOptions) {
    super(options);
  }
}

/** Convenience factory. Equivalent to `new NEditor(options)`. */
export function createEditor(options: NEditorOptions): NEditor {
  return new NEditor(options);
}
