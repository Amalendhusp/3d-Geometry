// The round control at the bottom of the left toolbar, for Mirror and
// Cut & Join alike (Palm → Swirl → Confirm).
//
// Choosing either tool switches face selection on at once, and the control
// shows a palm. Once a preview that can turn is shown (the green mirror
// image of a closed form against a face; the green piece of a Cut & Join
// face join), the palm becomes a swirl, centred in the control: Rotate
// preview. A tap on the swirl switches rotation on (the control turns
// saffron) and a drag on the preview then turns it about the axis through
// the face it joins; another tap switches it off (drags turn the view
// again). With the swirl focused, the arrow keys step to the next or the
// previous matching position. Either way a tap on green confirms and a tap
// on empty space cancels; the palm is then back for the next one.

import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

const MIRROR_TIP = 'Mirror: tap the face to mirror across (or a free edge of a flat net)';
const JOIN_TIP = 'Cut & Join: tap a face on the piece to move, then a matching face on the piece that stays fixed';

// What the control shows now: null (hidden), a palm or a swirl.
W.faceCtl = function () {
  if (this.placing) return null;
  if (this.state.tool === 'mirror' && this.state.mtool === 'mirror') {
    if (this.mirrorSpinApplies?.()) {
      const on = !!this.mirrorSpin;
      return { icon: 'swirl', pressed: on, label: 'Rotate preview', title: on ? 'Rotate preview is on: drag the green copy to turn it; tap the green copy to add it (tap here to turn rotation off)' : 'Rotate preview: tap, then drag the green copy to turn it about the face it joins' };
    }
    return { icon: 'palm', label: 'Face selection', title: MIRROR_TIP };
  }
  if (this.palmLive?.()) {
    const pv = this.palm;
    if (pv && pv.stage === 'show') {
      const on = !!this.palmSpin;
      return { icon: 'swirl', pressed: on, label: 'Rotate preview', title: on ? `Rotate preview is on: drag the green ${pv.name} to turn it; tap it to join (tap here to turn rotation off)` : `Rotate preview: tap, then drag the green ${pv.name} to turn it about the face it joins` };
    }
    return { icon: 'palm', label: 'Face selection', title: pv && pv.stage === 'B' ? 'Cut & Join: now tap a matching face on the piece that stays fixed' : JOIN_TIP };
  }
  return null;
};

W.faceCtlTap = function () {
  const c = this.faceCtl();
  if (!c) return;
  if (c.icon === 'swirl') {
    if (this.state.tool === 'mirror') this.setMirrorSpin(!this.mirrorSpin);
    else this.setPalmSpin(!this.palmSpin);
    return;
  }
  this.app.toast(`${c.title}.`, 5000);
};

// The arrow keys on the swirl (with rotation on): the next matching position.
W.faceCtlStep = function (dir) {
  const c = this.faceCtl();
  if (!c || c.icon !== 'swirl' || !c.pressed) return false;
  return this.state.tool === 'mirror' ? this.mirrorStep(dir) : this.palmStep(dir);
};
