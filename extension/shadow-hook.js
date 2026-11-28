// Runs in the page's own JavaScript world. Shadow roots attached after load
// can't be seen by a MutationObserver, so announce each new one to the
// isolated-world content script, which then watches it for <video>s.
(() => {
  'use strict';
  const proto = Element.prototype;
  const original = proto.attachShadow;
  if (typeof original !== 'function' || original.__speedrunner) return;
  const wrapped = function attachShadow(init) {
    const root = original.call(this, init);
    try {
      this.dispatchEvent(new CustomEvent('speedrunner:shadow', { bubbles: true, composed: true }));
    } catch (_) { /* never break the page */ }
    return root;
  };
  Object.defineProperty(wrapped, '__speedrunner', { value: true });
  Object.defineProperty(wrapped, 'name', { value: 'attachShadow' });
  Object.defineProperty(wrapped, 'length', { value: original.length });
  wrapped.toString = () => original.toString();
  proto.attachShadow = wrapped;
})();
