// Panels that repaint themselves in the background replace the button a keyboard user is on, or
// disable it for a moment, and focus falls to the top of the page. A keeper remembers where focus was
// inside a panel and puts it back after the repaint, only if nothing else has taken it since.
const attr = (v) => String(v).replace(/["\\]/g, '\\$&');
/** How to find this control again after a repaint: its id, or its row, tag, classes and place. */
export function keyOf(node, root) {
  if (node.id) return { sel: `[id="${attr(node.id)}"]`, at: 0 };
  const row = node.closest?.('[data-position]');
  const cls = [...(node.classList || [])].filter((c) => c !== 'on').map((c) => `[class~="${attr(c)}"]`).join('');
  const sel = `${row && row !== node ? `[data-position="${attr(row.dataset.position)}"] ` : ''}${node.tagName.toLowerCase()}${cls}`;
  return { sel, at: Math.max(0, [...root.querySelectorAll(sel)].indexOf(node)) };
}
/** Watches `root`; call the result after a repaint. */
export function focusKeeper(root, doc = document) {
  let key = null;
  doc.addEventListener('focusin', (e) => { key = root.contains(e.target) ? keyOf(e.target, root) : null; });
  doc.addEventListener('pointerdown', () => { key = null; }, true); // a click elsewhere means it
  return () => {
    const a = doc.activeElement;
    if (!key || (a && a !== doc.body && a.isConnected && !a.disabled)) return;
    const n = root.querySelectorAll(key.sel)[key.at];
    if (n && !n.disabled) n.focus({ preventScroll: true });
  };
}
