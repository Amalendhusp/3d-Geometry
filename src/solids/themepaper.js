// The paper of unpainted panels: neutral white with a subtle tinge of the
// theme (themes.js paperTinge), in the view only, lit and shadowed as usual.
// The outside of every object is that paper whatever its kind (the two tones
// alternate between objects); the inside keeps its colour through the
// theme's paper grade. Highlights (the materials' glow), painted artwork,
// guides and lines are untouched. Saved files, exports and gallery
// thumbnails use the neutral white (PAPER_WHITE): a theme is only how the
// scene looks.

import { SolidsWorkspace } from './workspace.js';
import { paperColor, paperTinge, DEFAULT_THEME } from '../themes.js';

const W = SolidsWorkspace.prototype;

const tone = (m, key) => {
  if (m.userData.paperTheme === key) return;
  if (!m.userData.paperBase) m.userData.paperBase = `#${m.color.getHexString()}`;
  m.color.set(m.userData.paperOut ? paperTinge(key, m.userData.paperParity) : paperColor(key, m.userData.paperBase));
  m.userData.paperTheme = key;
};

const material0 = W.material;
W.material = function (side, parity, ...rest) {
  const m = material0.call(this, side, parity, ...rest);
  if (side === 'out' && m.userData.paperOut === undefined) { m.userData.paperOut = true; m.userData.paperParity = parity ? 1 : 0; }
  tone(m, this.app?.themeKey || DEFAULT_THEME);
  return m;
};

// The copies with a see-through mask (seethrough.js) take their paper's colour.
const syncMasked = (ws) => {
  if (!ws.meshes) return;
  for (const [, mm] of ws.meshes) {
    for (const mat of [mm.out?.material, mm.inn?.material]) {
      const b = mat?.userData?.seeBase;
      if (b && !mat.color.equals(b.color)) mat.color.copy(b.color);
    }
  }
};

const paperApply0 = W.paperApply;
W.paperApply = function (...args) {
  const r = paperApply0.apply(this, args);
  syncMasked(this);
  return r;
};

W.applyPaperTheme = function () {
  const key = this.app?.themeKey || DEFAULT_THEME;
  for (const m of this.matCache.values()) tone(m, key);
  syncMasked(this);
};
