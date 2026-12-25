// No hover tooltips. The browser's own title tooltip (long sentences that
// pop up over the workspace on a desktop, Safari included) is taken off
// every control, whether the title is in the page or set later by code.
// Each control keeps its accessible name: a title that was a control's only
// name becomes its aria-label. The short labels that ? shows (helplabels.js)
// and the Help dialog carry the explanations.

const named = (el) => {
  if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return true;
  if (el.labels && el.labels.length) return true;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return false;
  return (el.textContent || '').trim().length > 0;
};

function untip(el) {
  const t = el.getAttribute('title');
  if (t == null) return;
  el.removeAttribute('title');
  if (t.trim() && !named(el)) el.setAttribute('aria-label', t);
}

// (an SVG's <title> child shows the same tooltip: a drawn sheet keeps none)
function unSvgTitle(root) {
  for (const t of root.querySelectorAll ? root.querySelectorAll('svg title') : []) t.remove();
}

function sweep(root) {
  if (root.nodeType !== 1) return;
  if (root.hasAttribute('title')) untip(root);
  for (const el of root.querySelectorAll('[title]')) untip(el);
  if (root.tagName === 'title' && root.closest('svg')) root.remove(); else unSvgTitle(root);
}

export function noTips(doc = document) {
  if (!doc.body) return null;
  sweep(doc.body);
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') { if (m.target.hasAttribute('title')) untip(m.target); }
      else for (const n of m.addedNodes) sweep(n);
    }
  });
  mo.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
  return mo;
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => noTips(), { once: true });
  else noTips();
}
