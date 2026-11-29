// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';

import {
  asElement,
  hasInputType,
  isApplePlatform,
  isElement,
  isNode,
  isShadowRoot,
  isTextNode,
} from './dom.ts';

/**
 * The realm-safety contract.
 *
 * `instanceof Node` compares against the constructor of the realm the *script*
 * loaded in, so a node from an iframe's document — the CMS and theme-preview
 * pattern — is rejected even though it is a perfectly valid node.
 *
 * A genuine second realm cannot be built under happy-dom (it shares its
 * constructors between Windows), so these tests pin the property that actually
 * matters instead: the helpers accept anything shaped like a node, and would
 * therefore accept a foreign one. A rewrite to `instanceof` fails every case
 * marked "foreign" below.
 */

/** What a node from another realm looks like to a check in this one. */
const foreignElement = { nodeType: 1, nodeName: 'DIV' } as unknown as Element;
const foreignText = { nodeType: 3, nodeName: '#text' } as unknown as Text;

describe('isNode', () => {
  test('accepts a real node', () => {
    expect(isNode(document.createElement('div'))).toBe(true);
    expect(isNode(document.createTextNode('x'))).toBe(true);
  });

  test('accepts a foreign node, which is the whole point', () => {
    expect(isNode(foreignElement)).toBe(true);
    expect(isNode(foreignText)).toBe(true);
  });

  test('rejects non-nodes', () => {
    for (const value of [null, undefined, 'div', 42, {}, { nodeType: 1 }, { nodeName: 'DIV' }]) {
      expect(isNode(value)).toBe(false);
    }
  });
});

describe('isElement', () => {
  test('accepts a real element and rejects a text node', () => {
    expect(isElement(document.createElement('div'))).toBe(true);
    expect(isElement(document.createTextNode('x'))).toBe(false);
  });

  test('accepts a foreign element', () => {
    expect(isElement(foreignElement)).toBe(true);
    expect(isElement(foreignText)).toBe(false);
  });
});

describe('isTextNode', () => {
  test('accepts a real text node and rejects an element', () => {
    expect(isTextNode(document.createTextNode('x'))).toBe(true);
    expect(isTextNode(document.createElement('div'))).toBe(false);
  });

  test('accepts a foreign text node', () => {
    expect(isTextNode(foreignText)).toBe(true);
    expect(isTextNode(foreignElement)).toBe(false);
  });
});

describe('isShadowRoot', () => {
  test('accepts an open root and a closed one, which only `getRootNode` reaches', () => {
    for (const mode of ['open', 'closed'] as const) {
      const host = document.createElement('div');
      const root = host.attachShadow({ mode });
      const inside = root.appendChild(document.createElement('span'));

      expect(isShadowRoot(inside.getRootNode())).toBe(true);
      expect(isShadowRoot(root)).toBe(true);
    }
  });

  test('accepts a foreign root', () => {
    const foreign = { nodeType: 11, nodeName: '#document-fragment', host: foreignElement };

    expect(isShadowRoot(foreign)).toBe(true);
  });

  test('rejects an <a> and an <area>, which have a `host` of their own', () => {
    expect('host' in document.createElement('a')).toBe(true);
    expect(isShadowRoot(document.createElement('a'))).toBe(false);
    expect(isShadowRoot(document.createElement('area'))).toBe(false);
  });

  test('rejects a document, a plain fragment and an element', () => {
    expect(isShadowRoot(document)).toBe(false);
    expect(isShadowRoot(document.createDocumentFragment())).toBe(false);
    expect(isShadowRoot(document.createElement('div'))).toBe(false);
    expect(isShadowRoot(foreignElement)).toBe(false);
    expect(isShadowRoot(null)).toBe(false);
  });
});

describe('asElement', () => {
  test('returns an element unchanged', () => {
    const el = document.createElement('div');

    expect(asElement(el)).toBe(el);
  });

  test('returns the parent of a text node', () => {
    const el = document.createElement('div');
    el.append('hello');

    expect(asElement(el.firstChild)).toBe(el);
  });

  test('returns null for a non-node', () => {
    expect(asElement('div')).toBeNull();
    expect(asElement(null)).toBeNull();
  });

  test('accepts a foreign element', () => {
    expect(asElement(foreignElement)).toBe(foreignElement);
  });
});

describe('hasInputType', () => {
  test('recognises an input event by shape, not by constructor', () => {
    expect(hasInputType({ inputType: 'insertText' } as unknown as Event)).toBe(true);
    expect(hasInputType(new Event('input'))).toBe(false);
  });
});

// One statement of "is this an Apple keyboard", for the editor's `Mod` and
// the toolbar's tooltips alike: read from the window it is handed, never a
// global, `userAgentData` before the frozen `platform`, both anchored.
describe('isApplePlatform', () => {
  const view = (navigator: unknown) => ({ navigator }) as unknown as Window & typeof globalThis;

  test('reads the platform of the window it is given', () => {
    expect(isApplePlatform(view({ platform: 'MacIntel' }))).toBe(true);
    expect(isApplePlatform(view({ platform: 'iPhone' }))).toBe(true);
    expect(isApplePlatform(view({ platform: 'Win32' }))).toBe(false);
    expect(isApplePlatform(view({ platform: 'Linux x86_64' }))).toBe(false);
  });

  test('userAgentData wins over the frozen platform string', () => {
    expect(
      isApplePlatform(view({ platform: 'MacIntel', userAgentData: { platform: 'Windows' } })),
    ).toBe(false);
    expect(isApplePlatform(view({ platform: 'Win32', userAgentData: { platform: 'macOS' } }))).toBe(
      true,
    );
  });

  test('a platform that only mentions one later on does not match, and no window is none', () => {
    expect(isApplePlatform(view({ platform: 'Linux (not Mac)' }))).toBe(false);
    expect(isApplePlatform(view({}))).toBe(false);
    expect(isApplePlatform(null)).toBe(false);
  });
});
