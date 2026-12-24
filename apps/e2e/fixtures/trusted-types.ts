/**
 * The editor on a page that enforces Trusted Types (trusted-types.html), from
 * the built package as a consumer mounts it. Every violation the page reports
 * is kept on `window.__violations` for the spec to read.
 */
import { createEditor, type NEditor } from '@neditor/core';

declare global {
  interface Window {
    __violations: string[];
    __tt: NEditor;
  }
}

window.__violations = [];
document.addEventListener('securitypolicyviolation', (event) => {
  window.__violations.push(`${event.violatedDirective}: ${event.blockedURI}`);
});

window.__tt = createEditor({
  element: document.querySelector<HTMLElement>('#stage')!,
  doc: { blocks: [{ id: 'p1', type: 'paragraph', content: [], depth: 0 }] },
});
