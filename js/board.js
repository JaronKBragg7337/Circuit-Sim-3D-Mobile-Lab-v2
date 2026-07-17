/**
 * board.js — procedural 3D models of the breadboard and Arduino Uno, plus
 * the coordinate maps that tie hole ids ("a12", "rail+") and Arduino header
 * pin ids ("D13", "A0", "5V", ...) to world positions.
 *
 * Picking: the breadboard top is a single plane; a raycast hit point is
 * converted analytically to the nearest hole id. Arduino pins are small
 * invisible cylinders that are raycast-picked directly.
 */

import * as THREE from 'three';

export const PITCH = 0.28;
export const BOARD_TOP_Y = 0.8;
export const BOARD_W = 9.2;
export const BOARD_D = 5.4;

const COL_X0 = -14.5 * PITCH;              // x of column 1
const ROW_Z = {
  a: -1.40, b: -1.12, c: -0.84, d: -0.56, e: -0.28,
  f: 0.28, g: 0.56, h: 0.84, i: 1.12, j: 1.40,
};
const RAIL_Z = { 'rail+': -2.24, 'rail-': -1.96, 'railB+': 1.96, 'railB-': 2.24 };
const ROW_OF_INDEX = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
const INDEX_OF_ROW = Object.fromEntries(ROW_OF_INDEX.map((r, i) => [r, i]));

export function colToX(col) { return COL_X0 + (col - 1) * PITCH; } // col 1..30
export function rowToZ(row) { return ROW_Z[row]; }

/** World position of a strip hole like "a12" (on the board top surface). */
export function holePos(holeId) {
  const m = /^([a-j])(\d{1,2})$/.exec(holeId);
  if (!m) return null;
  return new THREE.Vector3(colToX(Number(m[2])), BOARD_TOP_Y, ROW_Z[m[1]]);
}

/** World position of a rail hole (railId in RAIL_Z, col 1..30). */
export function railPos(railId, col = 15) {
  return new THREE.Vector3(colToX(Math.min(30, Math.max(1, col))), BOARD_TOP_Y, RAIL_Z[railId]);
}

/** Offset a hole id by (dcol, drow) with rotation in 90-degree steps. */
export function offsetHole(holeId, dcol, drow, rot = 0) {
  const m = /^([a-j])(\d{1,2})$/.exec(holeId);
  if (!m) return null;
  let dc = dcol, dr = drow;
  for (let i = 0; i < ((rot % 4) + 4) % 4; i++) { const t = dc; dc = -dr; dr = t; }
  const row = INDEX_OF_ROW[m[1]] + dr;
  const col = Number(m[2]) + dc;
  if (row < 0 || row > 9 || col < 1 || col > 30) return null;
  return ROW_OF_INDEX[row] + col;
}

/* ------------------------------------------------------------------ */
/* Canvas texture helper                                               */
/* ------------------------------------------------------------------ */

export function makeCanvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------------ */
/* Breadboard                                                          */
/* ------------------------------------------------------------------ */

function buildBreadboardTexture() {
  return makeCanvasTexture(1024, 600, (ctx, W, H) => {
    const px = (x) => ((x + BOARD_W / 2) / BOARD_W) * W;
    const py = (z) => ((z + BOARD_D / 2) / BOARD_D) * H;
    ctx.fillStyle = '#f2efe6';
    ctx.fillRect(0, 0, W, H);
    // subtle ABS speckle
    ctx.fillStyle = 'rgba(0,0,0,0.025)';
    for (let i = 0; i < 900; i++)
      ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
    // center channel
    ctx.fillStyle = '#e0dccf';
    ctx.fillRect(0, py(-0.16), W, py(0.16) - py(-0.16));
    // rail stripes
    ctx.fillStyle = '#c4443a';
    ctx.fillRect(px(colToX(1)) - 8, py(RAIL_Z['rail+'] - 0.19), px(colToX(30)) - px(colToX(1)) + 16, 5);
    ctx.fillRect(px(colToX(1)) - 8, py(RAIL_Z['railB+'] - 0.19), px(colToX(30)) - px(colToX(1)) + 16, 5);
    ctx.fillStyle = '#3a5f9e';
    ctx.fillRect(px(colToX(1)) - 8, py(RAIL_Z['rail-'] + 0.14), px(colToX(30)) - px(colToX(1)) + 16, 5);
    ctx.fillRect(px(colToX(1)) - 8, py(RAIL_Z['railB-'] + 0.14), px(colToX(30)) - px(colToX(1)) + 16, 5);
    // rail +/- marks
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#c4443a';
    ctx.fillText('+', px(colToX(1)) - 18, py(RAIL_Z['rail+']) + 7);
    ctx.fillText('+', px(colToX(1)) - 18, py(RAIL_Z['railB+']) + 7);
    ctx.fillStyle = '#3a5f9e';
    ctx.fillText('−', px(colToX(1)) - 18, py(RAIL_Z['rail-']) + 7);
    ctx.fillText('−', px(colToX(1)) - 18, py(RAIL_Z['railB-']) + 7);
    // column numbers in the center channel
    ctx.fillStyle = '#9a9484';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    for (let c = 1; c <= 30; c++) {
      ctx.fillText(String(c), px(colToX(c)), py(-0.045) + 4);
      ctx.fillText(String(c), px(colToX(c)), py(0.10) + 4);
    }
    // row letters
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#8a8474';
    for (const r of ['a', 'b', 'c', 'd', 'e']) ctx.fillText(r, px(-4.48), py(ROW_Z[r]) + 4);
    for (const r of ['f', 'g', 'h', 'i', 'j']) ctx.fillText(r, px(-4.48), py(ROW_Z[r]) + 4);
    ctx.textAlign = 'left';
  });
}

function createBreadboard() {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf0ece0, roughness: 0.85, metalness: 0.0 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W, BOARD_TOP_Y, BOARD_D), bodyMat);
  body.position.y = BOARD_TOP_Y / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // bevel-ish base plate
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(BOARD_W + 0.25, 0.08, BOARD_D + 0.25),
    new THREE.MeshStandardMaterial({ color: 0xd8d3c4, roughness: 0.9 })
  );
  base.position.y = 0.04;
  base.receiveShadow = true;
  group.add(base);

  // labeled top surface
  const top = new THREE.Mesh(
    new THREE.PlaneGeometry(BOARD_W, BOARD_D),
    new THREE.MeshStandardMaterial({ map: buildBreadboardTexture(), roughness: 0.85 })
  );
  top.rotation.x = -Math.PI / 2;
  top.position.y = BOARD_TOP_Y + 0.001;
  top.receiveShadow = true;
  group.add(top);

  // holes (one instanced mesh: 300 strip holes + 120 rail holes)
  const holeGeo = new THREE.BoxGeometry(0.16, 0.03, 0.16);
  const holeMat = new THREE.MeshStandardMaterial({ color: 0x33302a, roughness: 0.6, metalness: 0.3 });
  const inst = new THREE.InstancedMesh(holeGeo, holeMat, 420);
  const m = new THREE.Matrix4();
  let idx = 0;
  for (const r of ROW_OF_INDEX)
    for (let c = 1; c <= 30; c++)
      inst.setMatrixAt(idx++, m.makeTranslation(colToX(c), BOARD_TOP_Y + 0.005, ROW_Z[r]));
  for (const rail of Object.keys(RAIL_Z))
    for (let c = 1; c <= 30; c++)
      inst.setMatrixAt(idx++, m.makeTranslation(colToX(c), BOARD_TOP_Y + 0.005, RAIL_Z[rail]));
  inst.instanceMatrix.needsUpdate = true;
  group.add(inst);

  return { group, top };
}

/* ------------------------------------------------------------------ */
/* Arduino Uno                                                         */
/* ------------------------------------------------------------------ */

export const ARDUINO_POS = new THREE.Vector3(1.0, 0, -5.85);

const HEADER_PINS = []; // { id, x, z }
(function layoutHeaders() {
  const dz = 2.42;
  for (let i = 0; i < 8; i++) HEADER_PINS.push({ id: 'D' + i, x: -2.50 + i * PITCH, z: -dz });
  const d2 = ['D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'GND', 'AREF'];
  d2.forEach((id, i) => HEADER_PINS.push({ id, x: 0.36 + i * PITCH, z: -dz }));
  const pw = ['RST', '3V3', '5V', 'GND', 'GND2', 'VIN'];
  pw.forEach((id, i) => HEADER_PINS.push({ id, x: -2.50 + i * PITCH, z: dz }));
  for (let i = 0; i < 6; i++) HEADER_PINS.push({ id: 'A' + i, x: 0.36 + i * PITCH, z: dz });
})();

export function arduinoPinPos(id) {
  const p = HEADER_PINS.find((h) => h.id === id);
  if (!p) return null;
  return new THREE.Vector3(ARDUINO_POS.x + p.x, 0.78, ARDUINO_POS.z + p.z);
}

export function arduinoPinIds() { return HEADER_PINS.map((p) => p.id); }

function headerLabelTexture(labels, padLeft = '') {
  const n = labels.length;
  return makeCanvasTexture(n * 64, 72, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#efece2';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    labels.forEach((s, i) => ctx.fillText(s, i * 64 + 32, 48));
  });
}

function createHeaderRow(pins, zLocal, group) {
  // black plastic strip
  const w = pins.length * PITCH + 0.06;
  const strip = new THREE.Mesh(
    new THREE.BoxGeometry(w, 0.32, 0.3),
    new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.55 })
  );
  const cx = pins.reduce((a, p) => a + p.x, 0) / pins.length;
  strip.position.set(cx, 0.62, zLocal);
  strip.castShadow = true;
  group.add(strip);
  // metal sockets + invisible pick cylinders
  const sockGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.34, 10);
  const sockMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.8 });
  const pickGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.55, 8);
  const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const picks = [];
  for (const p of pins) {
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.position.set(p.x, 0.62, zLocal);
    group.add(sock);
    const pick = new THREE.Mesh(pickGeo, pickMat);
    pick.position.set(p.x, 0.68, zLocal);
    pick.userData.pinId = p.id;
    pick.userData.kind = 'arduinoPin';
    group.add(pick);
    picks.push(pick);
  }
  // label plane
  const labels = pins.map((p) => p.id.replace('GND2', 'GND'));
  const tex = headerLabelTexture(labels);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(pins.length * PITCH, 0.3),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  label.rotation.x = -Math.PI / 2;
  label.position.set(cx, 0.795, zLocal + (zLocal > 0 ? 0.34 : -0.34));
  group.add(label);
  return picks;
}

function createArduino() {
  const group = new THREE.Group();
  group.position.copy(ARDUINO_POS);
  const picks = [];

  // PCB
  const pcbMat = new THREE.MeshStandardMaterial({ color: 0x1a5f8a, roughness: 0.5, metalness: 0.15 });
  const pcb = new THREE.Mesh(new THREE.BoxGeometry(6.9, 0.14, 5.35), pcbMat);
  pcb.position.y = 0.42;
  pcb.castShadow = true;
  pcb.receiveShadow = true;
  group.add(pcb);
  // silkscreen-ish top print
  const silkTex = makeCanvasTexture(512, 400, (ctx, W, H) => {
    ctx.fillStyle = '#1a5f8a'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = 'bold 44px sans-serif';
    ctx.fillText('ARDUINO UNO', 120, 210);
    ctx.font = '26px sans-serif';
    ctx.fillText('circuit-sim edition', 150, 250);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, W - 16, H - 16);
  });
  const silk = new THREE.Mesh(
    new THREE.PlaneGeometry(6.9, 5.35),
    new THREE.MeshStandardMaterial({ map: silkTex, roughness: 0.5, transparent: true, opacity: 0.96 })
  );
  silk.rotation.x = -Math.PI / 2;
  silk.position.y = 0.492;
  group.add(silk);

  // USB-B connector (silver)
  const usb = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.5, 1.35),
    new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.25, metalness: 0.9 })
  );
  usb.position.set(-2.75, 0.72, -1.6);
  usb.castShadow = true;
  group.add(usb);
  // barrel jack
  const jack = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.42, 0.55, 18),
    new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.5 })
  );
  jack.rotation.x = Math.PI / 2;
  jack.position.set(-2.85, 0.68, 0.6);
  jack.castShadow = true;
  group.add(jack);
  // ATmega328P chip
  const chip = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 0.22, 3.1),
    new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.4 })
  );
  chip.position.set(0.7, 0.6, 0.1);
  chip.castShadow = true;
  group.add(chip);
  // crystal
  const xtal = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.12, 0.5, 4, 10),
    new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: 0.85, roughness: 0.3 })
  );
  xtal.rotation.z = Math.PI / 2;
  xtal.position.set(0.7, 0.56, -1.9);
  group.add(xtal);
  // reset button
  const rst = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, 0.16, 12),
    new THREE.MeshStandardMaterial({ color: 0xd8d3c4, roughness: 0.6 })
  );
  rst.position.set(-2.9, 0.56, 1.9);
  group.add(rst);
  // power LED (green) + D13 LED (amber)
  const ledP = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.08, 0.2),
    new THREE.MeshStandardMaterial({ color: 0x2fae4e, emissive: 0x1d7a34, emissiveIntensity: 1.2 })
  );
  ledP.position.set(2.4, 0.53, 0.4);
  group.add(ledP);
  const led13 = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.08, 0.2),
    new THREE.MeshStandardMaterial({ color: 0xd7a13a, emissive: 0x6a4a10, emissiveIntensity: 0.6 })
  );
  led13.position.set(2.4, 0.53, -0.1);
  group.add(led13);
  group.userData.led13 = led13;

  // headers
  const rows = [
    HEADER_PINS.filter((p) => p.z < 0 && p.id.match(/^D[0-7]$/)),
    HEADER_PINS.filter((p) => p.z < 0 && !p.id.match(/^D[0-7]$/)),
    HEADER_PINS.filter((p) => p.z > 0 && ['RST', '3V3', '5V', 'GND', 'GND2', 'VIN'].includes(p.id)),
    HEADER_PINS.filter((p) => p.z > 0 && p.id.startsWith('A')),
  ];
  for (const row of rows) picks.push(...createHeaderRow(row, row[0].z, group));

  // rubber feet
  const footGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.35, 10);
  const footMat = new THREE.MeshStandardMaterial({ color: 0x26262a, roughness: 0.9 });
  for (const [fx, fz] of [[-3.1, -2.3], [3.1, -2.3], [-3.1, 2.3], [3.1, 2.3]]) {
    const f = new THREE.Mesh(footGeo, footMat);
    f.position.set(fx, 0.175, fz);
    group.add(f);
  }
  return { group, picks, led13 };
}

/* ------------------------------------------------------------------ */
/* Board (breadboard + arduino + highlight markers)                    */
/* ------------------------------------------------------------------ */

export class Board {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    const bb = createBreadboard();
    this.breadboardGroup = bb.group;
    this.topPlane = bb.top;
    this.group.add(bb.group);
    const uno = createArduino();
    this.arduinoGroup = uno.group;
    this.arduinoPicks = uno.picks;
    this.led13Mesh = uno.led13;
    this.group.add(uno.group);
    scene.add(this.group);

    // highlight marker pool
    this._markers = [];
    const markerGeo = new THREE.RingGeometry(0.09, 0.135, 16);
    const markerMat = new THREE.MeshBasicMaterial({
      color: 0xffb04a, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let i = 0; i < 160; i++) {
      const mk = new THREE.Mesh(markerGeo, markerMat);
      mk.rotation.x = -Math.PI / 2;
      mk.visible = false;
      mk.renderOrder = 5;
      this.scene.add(mk);
      this._markers.push(mk);
    }
  }

  /** Raycast targets for hole/pin picking. */
  get pickTargets() { return [this.topPlane, ...this.arduinoPicks]; }

  /**
   * Convert a world point on the breadboard top to a hole reference.
   * Returns { id, col } where id is "a12" style or a rail name (col set for rails).
   */
  holeFromPoint(p) {
    const col = Math.round((p.x - COL_X0) / PITCH) + 1;
    if (col < 1 || col > 30) return null;
    const x = colToX(col);
    if (Math.abs(p.x - x) > PITCH * 0.45) return null;
    let best = null, bestD = 1e9;
    for (const [row, z] of Object.entries(ROW_Z)) {
      const d = Math.abs(p.z - z);
      if (d < bestD) { bestD = d; best = { id: row + col, col }; }
    }
    for (const [rail, z] of Object.entries(RAIL_Z)) {
      const d = Math.abs(p.z - z);
      if (d < bestD) { bestD = d; best = { id: rail, col }; }
    }
    return bestD <= PITCH * 0.55 ? best : null;
  }

  /** World position for a hole reference ({id, col?}). */
  posOfHoleRef(ref) {
    if (!ref) return null;
    if (RAIL_Z[ref.id] !== undefined) return railPos(ref.id, ref.col ?? 15);
    return holePos(ref.id);
  }

  /** World position of any connectable node id (hole/rail/arduino pin). */
  posOfNode(nodeId, col) {
    if (RAIL_Z[nodeId] !== undefined) return railPos(nodeId, col ?? 15);
    if (holePos(nodeId)) return holePos(nodeId);
    const ap = arduinoPinPos(nodeId);
    if (ap) return ap;
    return null;
  }

  /** Highlight a set of hole refs (net highlight on hover). */
  highlight(refs, color = 0xffb04a) {
    this.clearHighlight();
    const n = Math.min(refs.length, this._markers.length);
    for (let i = 0; i < n; i++) {
      const pos = this.posOfHoleRef(refs[i]);
      if (!pos) continue;
      const mk = this._markers[i];
      mk.position.set(pos.x, pos.y + 0.02, pos.z);
      mk.material.color.setHex(color);
      mk.visible = true;
    }
  }

  clearHighlight() { for (const mk of this._markers) mk.visible = false; }
}
