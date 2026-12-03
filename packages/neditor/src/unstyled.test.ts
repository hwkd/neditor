// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import * as main from './index.ts';
import * as unstyled from './unstyled.ts';

/**
 * `@neditor/core/unstyled` is the main entry less its stylesheet string: the
 * same API, an editor that never injects, and nothing in the module graph that
 * reaches `styles.ts` (that last half is the build's, pinned by the bundle
 * check in `scripts/check-dts.mjs` and measured in the PR).
 */
const STYLE = 'style[data-neditor-styles]';

const mounted: { destroy(): void }[] = [];

afterEach(() => {
  while (mounted.length > 0) {
    mounted.pop()?.destroy();
  }

  document.head.querySelectorAll(STYLE).forEach((style) => style.remove());
  document.body.replaceChildren();
});

function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);

  return element;
}

describe('@neditor/core/unstyled', () => {
  test('exports everything the main entry does but the stylesheet', () => {
    const missing = Object.keys(main).filter((name) => !(name in unstyled));

    expect(missing.sort()).toEqual(['NEDITOR_STYLES', 'injectStyles']);
    expect(Object.keys(unstyled).filter((name) => !(name in main))).toEqual([]);
  });

  test('mounts a working editor and injects nothing', () => {
    const editor = unstyled.createEditor({ element: host() });
    mounted.push(editor);

    expect(document.querySelector(STYLE)).toBeNull();
    expect(editor).toBeInstanceOf(unstyled.NEditor);
    expect(editor.getDocument().blocks).toHaveLength(1);
  });

  test('injects nothing into a shadow root either', () => {
    const wrapper = host();
    const shadow = wrapper.attachShadow({ mode: 'open' });
    const element = document.createElement('div');
    shadow.append(element);
    mounted.push(new unstyled.NEditor({ element }));

    expect(shadow.querySelector(STYLE)).toBeNull();
    expect(document.querySelector(STYLE)).toBeNull();
  });

  test('refuses injectStyles: true before mounting anything', () => {
    const element = host();

    expect(() => unstyled.createEditor({ element, injectStyles: true })).toThrow(
      /@neditor\/core\/styles\.css/,
    );
    expect(element.childElementCount).toBe(0);
    expect(element.className).toBe('');

    // Nothing was left claiming the element: it mounts once the option goes.
    const editor = unstyled.createEditor({ element, injectStyles: false });
    mounted.push(editor);
    expect(element.childElementCount).toBeGreaterThan(0);
  });

  test('the main entry still injects by default, and not when told not to', () => {
    mounted.push(main.createEditor({ element: host(), injectStyles: false }));
    expect(document.querySelector(STYLE)).toBeNull();

    mounted.push(main.createEditor({ element: host() }));
    expect(document.head.querySelectorAll(STYLE)).toHaveLength(1);
    expect(document.querySelector(STYLE)?.textContent).toBe(main.NEDITOR_STYLES);
  });
});
