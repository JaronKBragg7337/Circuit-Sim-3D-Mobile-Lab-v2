/**
 * main.js — bootstrap: builds the scene, board, circuit engine and AVR
 * runner, then drives the requestAnimationFrame loop. The heavy lifting
 * lives in ui.js (App), scene3d.js, board.js, circuit.js and avr.js.
 */

import { Scene3D } from './scene3d.js';
import { Board } from './board.js';
import { Circuit } from './circuit.js';
import { AVRRunner } from './avr.js';
import { FIRMWARE } from './firmware.js';
import { App } from './ui.js';

const canvas = document.getElementById('scene');
const scene3d = new Scene3D(canvas);
const board = new Board(scene3d.scene);
const circuit = new Circuit();
const runner = new AVRRunner();
const app = new App({ scene3d, board, circuit, runner, firmware: FIRMWARE });

// default preset on load (shareable via #preset=<id>)
const hashPreset = new URLSearchParams(location.hash.slice(1)).get('preset');
const fresh = new URLSearchParams(location.search).get('fresh') === '1';
if (hashPreset) app.loadPreset(hashPreset);
else if (fresh || !app.restoreAutosave()) app.loadPreset('blink');
// ?paused=1 loads the preset without starting the clock (embeds, screenshots)
if (new URLSearchParams(location.search).get('paused') === '1') app.setRunning(false);
window.addEventListener('hashchange', () => {
  const id = new URLSearchParams(location.hash.slice(1)).get('preset');
  if (id && id !== app.currentPreset?.id) app.loadPreset(id);
});

let last = performance.now();
function loop(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  app.frame(dt);
  scene3d.render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
