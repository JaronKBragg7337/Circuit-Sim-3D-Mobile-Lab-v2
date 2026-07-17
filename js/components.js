/**
 * components.js — procedural 3D factories + visual animation for every
 * circuit component, and catenary-sag wire meshes. Electrical behavior
 * lives in circuit.js (ELECTRICAL); this module owns looks and interaction
 * visuals. Pin geometry: each def lists pins as { name, dc, dr } offsets in
 * breadboard hole units (col, row); the factory receives the actual local
 * positions of its pins so legs always land exactly in their holes.
 */

import * as THREE from 'three';
import { BOARD_TOP_Y, PITCH, makeCanvasTexture } from './board.js';
import { HD44780 } from './hd44780.js';

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const METAL = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.3, metalness: 0.85 });
const DARK_PLASTIC = new THREE.MeshStandardMaterial({ color: 0x1b1b1e, roughness: 0.55 });
const TAN = new THREE.MeshStandardMaterial({ color: 0xd9c9a0, roughness: 0.8 });

let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}

function leg(x, z, h = 0.45, r = 0.032) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 8), METAL);
  m.position.set(x, BOARD_TOP_Y + h / 2 - 0.06, z);
  return m;
}

function shadowed(mesh) { mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }

/** Group anchored at the anchor hole (world), pins at local offsets. */
function baseGroup(pinLocal) {
  const g = new THREE.Group();
  g.userData.pinLocal = pinLocal;
  return g;
}

const BAND_COLORS = [0x111111, 0x6b3a1f, 0xc02a22, 0xe07b24, 0xe8c832, 0x2f9e4f, 0x2a4fbf, 0x7a3fa0, 0x8a8a8a, 0xf2f2f2];

/** Resistor color bands for an ohm value: [digit, digit, multiplier, tolerance]. */
export function resistorBands(ohms) {
  let exp = 0;
  let v = ohms;
  while (v >= 100) { v /= 10; exp++; }
  v = Math.round(v);
  if (v >= 100) v = 99;
  const d1 = Math.floor(v / 10), d2 = v % 10;
  return [d1, d2, Math.min(exp, 7), -1]; // -1 = gold tolerance
}

function bandMesh(colorIdx, x, r) {
  const color = colorIdx < 0 ? 0xc9a227 : BAND_COLORS[colorIdx];
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 0.09, 14),
    new THREE.MeshStandardMaterial({ color, roughness: 0.6 })
  );
  m.rotation.z = Math.PI / 2;
  m.position.x = x;
  return m;
}

/* ------------------------------------------------------------------ */
/* Component definitions                                               */
/* ------------------------------------------------------------------ */

export const COMPONENT_DEFS = {};

/* ---- LED ---- */
COMPONENT_DEFS.led = {
  name: 'LED',
  pins: [{ name: 'anode', dc: 0, dr: 0 }, { name: 'kathode', dc: 0, dr: 1 }],
  defaultProps: { color: 'red' },
  propOptions: { color: ['red', 'green', 'yellow', 'blue'] },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const pa = pinLocal.anode, pk = pinLocal.kathode;
    group.add(leg(pa.x, pa.z, 0.5), leg(pk.x, pk.z, 0.42));
    const colorHex = { red: 0xe03028, green: 0x2fd050, yellow: 0xe8c832, blue: 0x3070e0 }[props.color] ?? 0xe03028;
    const domeMat = new THREE.MeshStandardMaterial({
      color: colorHex, transparent: true, opacity: 0.72, roughness: 0.25,
      emissive: colorHex, emissiveIntensity: 0,
    });
    const mid = pa.clone().add(pk).multiplyScalar(0.5);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.24, 16), domeMat);
    body.position.set(mid.x, BOARD_TOP_Y + 0.55, mid.z);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    cap.position.set(mid.x, BOARD_TOP_Y + 0.67, mid.z);
    body.castShadow = true;
    group.add(body, cap);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: colorHex, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(0.9);
    glow.position.copy(cap.position);
    group.add(glow);
    return { group, domeMat, glow, baseColor: new THREE.Color(colorHex) };
  },
  update(h, comp, dt) {
    const b = comp.state.burned ? 0 : (comp.state.brightness ?? 0);
    h.domeMat.emissiveIntensity = b * 2.2;
    h.glow.material.opacity = b * 0.75;
    h.glow.scale.setScalar(0.5 + b * 0.9);
    if (comp.state.burned) {
      h.domeMat.color.setHex(0x2a2320);
      h.domeMat.opacity = 0.9;
      if (!h.smoked) { h.smoked = true; h.smokeT = 0; }
    }
    if (h.smoked && h.smokeT < 1.2) {
      h.smokeT += dt;
      if (!h.smoke) {
        h.smoke = new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTexture(), color: 0x777777, transparent: true, opacity: 0.55, depthWrite: false,
        }));
        h.smoke.position.copy(h.glow.position);
        h.group.add(h.smoke);
      }
      h.smoke.position.y += dt * 0.5;
      h.smoke.scale.setScalar(0.3 + h.smokeT * 0.8);
      h.smoke.material.opacity = Math.max(0, 0.55 - h.smokeT * 0.45);
    }
  },
};

/* ---- Four-lead common-cathode RGB LED ---- */
COMPONENT_DEFS.rgbled = {
  name: 'RGB LED',
  category: 'Output',
  description: 'Four-lead, mixed-color light',
  pins: [
    { name: 'r', dc: 0, dr: 0 }, { name: 'g', dc: 1, dr: 0 },
    { name: 'b', dc: 2, dr: 0 }, { name: 'k', dc: 3, dr: 0 },
  ],
  defaultProps: {},
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const heights = { r: 0.44, g: 0.48, b: 0.44, k: 0.38 };
    for (const [name, p] of Object.entries(pinLocal)) group.add(leg(p.x, p.z, heights[name], 0.026));
    const mid = pinLocal.g.clone().add(pinLocal.b).multiplyScalar(0.5);
    const domeMat = new THREE.MeshPhysicalMaterial({
      color: 0xe8eef2, transparent: true, opacity: 0.55, roughness: 0.18,
      transmission: 0.15, thickness: 0.2, emissive: 0xffffff, emissiveIntensity: 0,
    });
    const base = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.25, 22), domeMat));
    base.position.set(mid.x, BOARD_TOP_Y + 0.54, mid.z);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.25, 22, 14, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    cap.position.set(mid.x, BOARD_TOP_Y + 0.665, mid.z);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.31, 0.31, 0.055, 24),
      new THREE.MeshStandardMaterial({ color: 0xd8dce0, transparent: true, opacity: 0.68, roughness: 0.25 })
    );
    collar.position.set(mid.x, BOARD_TOP_Y + 0.42, mid.z);
    // Visible internal emitters keep the part recognizable even while off.
    const chips = new THREE.Group();
    for (const [x, color] of [[-0.09, 0xd92f2f], [0, 0x31d45a], [0.09, 0x3575e8]]) {
      const chip = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, 0.035, 0.09),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.2, metalness: 0.2 })
      );
      chip.position.set(x, 0, 0);
      chips.add(chip);
    }
    chips.position.set(mid.x, BOARD_TOP_Y + 0.49, mid.z);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffffff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(1.0);
    glow.position.set(mid.x, BOARD_TOP_Y + 0.68, mid.z);
    group.add(collar, base, cap, chips, glow);
    return { group, domeMat, glow, chips };
  },
  update(h, comp) {
    const b = comp.state.brightness || { r: 0, g: 0, b: 0 };
    const peak = Math.max(b.r || 0, b.g || 0, b.b || 0);
    const mix = new THREE.Color(Math.min(1, b.r || 0), Math.min(1, b.g || 0), Math.min(1, b.b || 0));
    h.domeMat.emissive.copy(mix);
    h.domeMat.emissiveIntensity = peak * 2.6;
    h.glow.material.color.copy(peak > 0.001 ? mix : new THREE.Color(0xffffff));
    h.glow.material.opacity = peak * 0.78;
    h.glow.scale.setScalar(0.55 + peak * 1.05);
    h.chips.children.forEach((chip, i) => {
      const value = [b.r || 0, b.g || 0, b.b || 0][i];
      chip.material.emissiveIntensity = 0.2 + value * 3;
    });
  },
};

/* ---- Resistor ---- */
COMPONENT_DEFS.resistor = {
  name: 'Resistor',
  pins: [{ name: 'p1', dc: 0, dr: 0 }, { name: 'p2', dc: 4, dr: 0 }],
  defaultProps: { ohms: 330 },
  propOptions: { ohms: [100, 220, 330, 1000, 4700, 10000] },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const p1 = pinLocal.p1, p2 = pinLocal.p2;
    group.add(leg(p1.x, p1.z, 0.42), leg(p2.x, p2.z, 0.42));
    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    const dir = p2.clone().sub(p1);
    const len = Math.max(0.4, dir.length() - 0.5);
    const holder = new THREE.Group();
    holder.position.set(mid.x, BOARD_TOP_Y + 0.42, mid.z);
    holder.rotation.y = -Math.atan2(dir.z, dir.x);
    const bodyMat = TAN.clone();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, len, 6, 12), bodyMat);
    body.rotation.z = Math.PI / 2;
    body.castShadow = true;
    holder.add(body);
    const bands = resistorBands(props.ohms);
    bands.forEach((bnd, i) => holder.add(bandMesh(bnd, -len / 2 + 0.22 + i * 0.17, 0.135)));
    group.add(holder);
    return { group, holder };
  },
  update() {},
};

/* ---- Signal / rectifier diode ---- */
COMPONENT_DEFS.diode = {
  name: 'Glass Diode',
  category: 'Basic',
  description: '1N4148, current flows one way',
  pins: [{ name: 'anode', dc: 0, dr: 0 }, { name: 'cathode', dc: 3, dr: 0 }],
  defaultProps: { model: '1N4148' },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const pa = pinLocal.anode, pk = pinLocal.cathode;
    group.add(leg(pa.x, pa.z, 0.38, 0.025), leg(pk.x, pk.z, 0.38, 0.025));
    const mid = pa.clone().add(pk).multiplyScalar(0.5);
    const dir = pk.clone().sub(pa);
    const holder = new THREE.Group();
    holder.position.set(mid.x, BOARD_TOP_Y + 0.38, mid.z);
    holder.rotation.y = -Math.atan2(dir.z, dir.x);
    const glass = shadowed(new THREE.Mesh(
      new THREE.CapsuleGeometry(0.105, 0.38, 6, 16),
      new THREE.MeshPhysicalMaterial({
        color: 0xd96a28, transparent: true, opacity: 0.68, roughness: 0.2,
        transmission: 0.12, thickness: 0.12,
      })
    ));
    glass.rotation.z = Math.PI / 2;
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.09, 18),
      new THREE.MeshStandardMaterial({ color: 0x26262a, roughness: 0.45 })
    );
    band.rotation.z = Math.PI / 2;
    band.position.x = 0.19;
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 7), METAL);
    inner.rotation.z = Math.PI / 2;
    holder.add(inner, glass, band);
    group.add(holder);
    return { group, glass };
  },
  update(h, comp) {
    h.glass.material.emissive = h.glass.material.emissive || new THREE.Color();
    h.glass.material.emissive.setHex(comp.state.conducting ? 0x5a1804 : 0x000000);
    h.glass.material.emissiveIntensity = comp.state.conducting ? 0.35 : 0;
  },
};

/* ---- Polarized electrolytic capacitor ---- */
COMPONENT_DEFS.capacitor = {
  name: 'Electrolytic Capacitor',
  category: 'Basic',
  description: 'Stores charge over time',
  pins: [{ name: 'p', dc: 0, dr: 0 }, { name: 'n', dc: 1, dr: 0 }],
  defaultProps: { microfarads: 100, polarized: true },
  propOptions: { microfarads: [1, 10, 47, 100, 470, 1000] },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const pp = pinLocal.p, pn = pinLocal.n;
    group.add(leg(pp.x, pp.z, 0.68, 0.027), leg(pn.x, pn.z, 0.48, 0.027));
    const mid = pp.clone().add(pn).multiplyScalar(0.5);
    const canMat = new THREE.MeshStandardMaterial({ color: 0x243645, roughness: 0.38, metalness: 0.35 });
    const can = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.64, 24), canMat));
    can.position.set(mid.x, BOARD_TOP_Y + 0.72, mid.z);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.07, 24), DARK_PLASTIC);
    base.position.set(mid.x, BOARD_TOP_Y + 0.41, mid.z);
    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.25, 0.035, 24),
      new THREE.MeshStandardMaterial({ color: 0xbfc4c8, roughness: 0.34, metalness: 0.88 })
    );
    top.position.set(mid.x, BOARD_TOP_Y + 1.055, mid.z);
    const ventMat = new THREE.MeshBasicMaterial({ color: 0x6f7478 });
    const ventA = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.008, 0.025), ventMat);
    const ventB = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.008, 0.31), ventMat);
    ventA.position.copy(top.position); ventB.position.copy(top.position);
    ventA.position.y += 0.019; ventB.position.y += 0.019;
    const stripe = new THREE.Mesh(
      new THREE.PlaneGeometry(0.18, 0.54),
      new THREE.MeshStandardMaterial({ color: 0xd9e1e5, roughness: 0.5, emissive: 0x000000 })
    );
    stripe.position.set(mid.x + 0.002, BOARD_TOP_Y + 0.72, mid.z + 0.271);
    const labelTex = makeCanvasTexture(128, 64, (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#eef3f5';
      ctx.font = 'bold 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${props.microfarads}µF`, W / 2, 35);
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText('−  −  −', W / 2, 58);
    });
    stripe.material.map = labelTex;
    group.add(base, can, top, ventA, ventB, stripe);
    return { group, canMat, stripe };
  },
  update(h, comp) {
    const warn = !!comp.state.reverseWarning;
    h.canMat.emissive = h.canMat.emissive || new THREE.Color();
    h.canMat.emissive.setHex(warn ? 0x6b160d : 0x000000);
    h.canMat.emissiveIntensity = warn ? 0.9 : 0;
    h.stripe.material.emissive.setHex(warn ? 0x8a2014 : 0x000000);
    h.stripe.material.emissiveIntensity = warn ? 0.75 : 0;
  },
};

/* ---- Pushbutton (momentary, optional latch) ---- */
COMPONENT_DEFS.button = {
  name: 'Button',
  pins: [{ name: 'l', dc: 0, dr: 0 }, { name: 'r', dc: 0, dr: 1 }],
  defaultProps: { pressed: false, latch: false },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const pl = pinLocal.l, pr = pinLocal.r;
    group.add(leg(pl.x, pl.z, 0.3), leg(pr.x, pr.z, 0.3));
    const mid = pl.clone().add(pr).multiplyScalar(0.5);
    const base = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.28, 0.72), DARK_PLASTIC));
    base.position.set(mid.x, BOARD_TOP_Y + 0.3, mid.z);
    const plunger = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.17, 0.16, 16),
      new THREE.MeshStandardMaterial({ color: 0xc03028, roughness: 0.5 })
    );
    plunger.position.set(mid.x, BOARD_TOP_Y + 0.5, mid.z);
    plunger.castShadow = true;
    group.add(base, plunger);
    return { group, plunger };
  },
  update(h, comp) {
    h.plunger.position.y = BOARD_TOP_Y + (comp.props.pressed ? 0.42 : 0.5);
  },
};

/* ---- Slide switch (latching) ---- */
COMPONENT_DEFS.switch = {
  name: 'Switch',
  pins: [{ name: 'p1', dc: 0, dr: 0 }, { name: 'p2', dc: 2, dr: 0 }],
  defaultProps: { closed: false },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const p1 = pinLocal.p1, p2 = pinLocal.p2;
    group.add(leg(p1.x, p1.z, 0.3), leg(p2.x, p2.z, 0.3));
    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    const dir = p2.clone().sub(p1);
    const holder = new THREE.Group();
    holder.position.set(mid.x, BOARD_TOP_Y + 0.26, mid.z);
    holder.rotation.y = -Math.atan2(dir.z, dir.x);
    const base = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.22, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.5, metalness: 0.3 })));
    const slider = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.2, 0.34),
      new THREE.MeshStandardMaterial({ color: 0xd8d3c4, roughness: 0.45 })));
    slider.position.y = 0.2;
    holder.add(base, slider);
    group.add(holder);
    return { group, slider };
  },
  update(h, comp) { h.slider.position.x = comp.props.closed ? 0.2 : -0.2; },
};

/* ---- Potentiometer ---- */
COMPONENT_DEFS.pot = {
  name: 'Potentiometer',
  pins: [{ name: 'a', dc: 0, dr: 0 }, { name: 'w', dc: 1, dr: 0 }, { name: 'b', dc: 2, dr: 0 }],
  defaultProps: { pos: 0.5, ohms: 10000 },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    for (const p of Object.values(pinLocal)) group.add(leg(p.x, p.z, 0.35));
    const c = pinLocal.w;
    const body = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.28, 24),
      new THREE.MeshStandardMaterial({ color: 0x2860a8, roughness: 0.45 })));
    body.position.set(c.x, BOARD_TOP_Y + 0.42, c.z);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.51, 0.08, 24), METAL);
    rim.position.set(c.x, BOARD_TOP_Y + 0.32, c.z);
    const knob = new THREE.Group();
    const knobMesh = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.22, 20),
      new THREE.MeshStandardMaterial({ color: 0xf0ece0, roughness: 0.4 })));
    const pointer = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x222222 }));
    pointer.position.set(0.14, 0.12, 0);
    knob.add(knobMesh, pointer);
    knob.position.set(c.x, BOARD_TOP_Y + 0.66, c.z);
    group.add(body, rim, knob);
    return { group, knob };
  },
  update(h, comp) {
    h.knob.rotation.y = THREE.MathUtils.lerp(2.35, -2.35, comp.props.pos);
  },
};

/* ---- LDR (photoresistor) ---- */
COMPONENT_DEFS.ldr = {
  name: 'LDR',
  pins: [{ name: 'p1', dc: 0, dr: 0 }, { name: 'p2', dc: 1, dr: 0 }],
  defaultProps: { light: 0.7 },
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const p1 = pinLocal.p1, p2 = pinLocal.p2;
    group.add(leg(p1.x, p1.z, 0.3), leg(p2.x, p2.z, 0.3));
    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    const faceTex = makeCanvasTexture(128, 128, (ctx) => {
      ctx.fillStyle = '#c8b060';
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = '#5a4a20';
      ctx.lineWidth = 7;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const y = 20 + i * 22;
        ctx.moveTo(14, y);
        ctx.lineTo(64, y);
        ctx.lineTo(64, y + 11);
        ctx.lineTo(114, y + 11);
      }
      ctx.stroke();
    });
    const disc = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.09, 24),
      new THREE.MeshStandardMaterial({ color: 0xc8c0a8, roughness: 0.4 })));
    disc.position.set(mid.x, BOARD_TOP_Y + 0.4, mid.z);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.3, 24),
      new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.35 }));
    face.rotation.x = -Math.PI / 2;
    face.position.set(mid.x, BOARD_TOP_Y + 0.447, mid.z);
    group.add(disc, face);
    return { group };
  },
  update() {},
};

/* ---- NPN transistor (2N2222, TO-92) ---- */
COMPONENT_DEFS.npn = {
  name: 'NPN 2N2222',
  pins: [{ name: 'e', dc: 0, dr: 0 }, { name: 'b', dc: 1, dr: 0 }, { name: 'c', dc: 2, dr: 0 }],
  defaultProps: {},
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    for (const p of Object.values(pinLocal)) group.add(leg(p.x, p.z, 0.35, 0.028));
    const c = pinLocal.b;
    const body = shadowed(new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.3, 0.5, 20, 1, false, 0, Math.PI),
      DARK_PLASTIC));
    body.rotation.y = Math.PI; // flat face toward +z... rotated to face viewer
    body.position.set(c.x, BOARD_TOP_Y + 0.55, c.z);
    group.add(body);
    return { group, body };
  },
  update(h, comp) {
    h.body.material = comp.state.conducting
      ? new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.4, emissive: 0x403010, emissiveIntensity: 0.5 })
      : DARK_PLASTIC;
  },
};

/* ---- DC motor ---- */
COMPONENT_DEFS.motor = {
  name: 'DC Motor',
  pins: [{ name: 'p', dc: 0, dr: 0 }, { name: 'n', dc: 3, dr: 0 }],
  defaultProps: {},
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const pp = pinLocal.p, pn = pinLocal.n;
    group.add(leg(pp.x, pp.z, 0.5), leg(pn.x, pn.z, 0.5));
    const mid = pp.clone().add(pn).multiplyScalar(0.5);
    const dir = pn.clone().sub(pp).normalize();
    const holder = new THREE.Group();
    holder.position.set(mid.x, BOARD_TOP_Y + 0.75, mid.z);
    holder.rotation.y = -Math.atan2(dir.z, dir.x);
    const body = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.0, 20),
      new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.3, metalness: 0.85 })));
    body.rotation.z = Math.PI / 2;
    const capB = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.12, 20),
      new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.5 }));
    capB.rotation.z = Math.PI / 2;
    capB.position.x = -0.55;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 10), METAL);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.7;
    const prop = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.7, 0.16),
        new THREE.MeshStandardMaterial({ color: 0xd05038, roughness: 0.5 }));
      blade.rotation.x = (i / 3) * Math.PI * 2;
      blade.castShadow = true;
      prop.add(blade);
    }
    prop.position.x = 0.95;
    holder.add(body, capB, shaft, prop);
    // little mount
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.6), DARK_PLASTIC);
    mount.position.y = -0.5;
    holder.add(mount);
    group.add(holder);
    return { group, prop };
  },
  update(h, comp, dt) {
    const rpm = comp.state.rpm ?? 0;
    h.prop.rotation.x += (rpm / 60) * Math.PI * 2 * dt;
  },
};

/* ---- Buzzer ---- */
COMPONENT_DEFS.buzzer = {
  name: 'Buzzer',
  pins: [{ name: 'p', dc: 0, dr: 0 }, { name: 'n', dc: 2, dr: 0 }],
  defaultProps: {},
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    const pp = pinLocal.p, pn = pinLocal.n;
    group.add(leg(pp.x, pp.z, 0.4), leg(pn.x, pn.z, 0.4));
    const mid = pp.clone().add(pn).multiplyScalar(0.5);
    const body = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.34, 22), DARK_PLASTIC));
    body.position.set(mid.x, BOARD_TOP_Y + 0.55, mid.z);
    const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.36, 12),
      new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 }));
    hole.position.copy(body.position);
    const plus = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14),
      new THREE.MeshBasicMaterial({ map: makeCanvasTexture(32, 32, (ctx) => {
        ctx.clearRect(0, 0, 32, 32);
        ctx.fillStyle = '#e8e4d8'; ctx.font = 'bold 28px sans-serif';
        ctx.textAlign = 'center'; ctx.fillText('+', 16, 25);
      }), transparent: true }));
    plus.rotation.x = -Math.PI / 2;
    plus.position.set(mid.x + 0.2, BOARD_TOP_Y + 0.725, mid.z + 0.12);
    group.add(body, hole, plus);
    return { group };
  },
  update() {},
};

/* ---- LCD 1602 (HD44780) ---- */
COMPONENT_DEFS.lcd = {
  name: 'LCD 16x2',
  pins: [
    { name: 'vss', dc: 0, dr: 0 }, { name: 'vdd', dc: 1, dr: 0 }, { name: 'v0', dc: 2, dr: 0 },
    { name: 'rs', dc: 3, dr: 0 }, { name: 'rw', dc: 4, dr: 0 }, { name: 'en', dc: 5, dr: 0 },
    { name: 'd0', dc: 6, dr: 0 }, { name: 'd1', dc: 7, dr: 0 }, { name: 'd2', dc: 8, dr: 0 },
    { name: 'd3', dc: 9, dr: 0 }, { name: 'd4', dc: 10, dr: 0 }, { name: 'd5', dc: 11, dr: 0 },
    { name: 'd6', dc: 12, dr: 0 }, { name: 'd7', dc: 13, dr: 0 },
    { name: 'a', dc: 14, dr: 0 }, { name: 'k', dc: 15, dr: 0 },
  ],
  defaultProps: {},
  create(props, pinLocal) {
    const group = baseGroup(pinLocal);
    for (const p of Object.values(pinLocal)) group.add(leg(p.x, p.z, 0.7, 0.035));
    const first = pinLocal.vss, last = pinLocal.k;
    const center = first.clone().add(last).multiplyScalar(0.5);
    const span = Math.abs(last.x - first.x) || 15 * PITCH;
    const holder = new THREE.Group();
    holder.position.set(center.x, BOARD_TOP_Y + 0.85, center.z);
    holder.rotation.x = -0.12; // slight tilt toward viewer
    const pcbW = span + 1.1;
    const pcb = shadowed(new THREE.Mesh(new THREE.BoxGeometry(pcbW, 0.12, 2.4),
      new THREE.MeshStandardMaterial({ color: 0x1c4f96, roughness: 0.5 })));
    holder.add(pcb);
    const bezel = shadowed(new THREE.Mesh(new THREE.BoxGeometry(pcbW - 1.0, 0.14, 1.7), DARK_PLASTIC));
    bezel.position.set(0, 0.12, -0.15);
    holder.add(bezel);

    // live canvas texture
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(pcbW - 1.35, 1.42),
      new THREE.MeshBasicMaterial({ map: tex }));
    screen.rotation.x = -Math.PI / 2;
    screen.position.set(0, 0.2, -0.15);
    holder.add(screen);
    group.add(holder);

    const decoder = new HD44780(16, 2);
    const h = { group, holder, canvas, ctx, tex, decoder, backlight: false };
    drawLcd(h, ['', ''], false);
    return h;
  },
  update(h, comp) {
    const powered = !!comp.state.powered;
    const blOn = powered && !comp.state.blOff;
    if (h.decoder.dirty || powered !== h._pow || blOn !== h.backlight) {
      h._pow = powered;
      h.backlight = blOn;
      h.decoder.powered = powered;
      drawLcd(h, h.decoder.getText(), blOn);
    }
  },
};

function drawLcd(h, lines, backlight) {
  const { ctx, canvas, tex } = h;
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = backlight ? '#a9cc8e' : '#1d2b1a';
  ctx.fillRect(0, 0, W, H);
  // character cell separators
  ctx.strokeStyle = backlight ? 'rgba(40,70,35,0.25)' : 'rgba(120,160,110,0.08)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 16; i++) {
    ctx.beginPath();
    ctx.moveTo((i * W) / 16, 4);
    ctx.lineTo((i * W) / 16, H - 4);
    ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
  if (backlight) {
    ctx.fillStyle = '#15210f';
    ctx.font = 'bold 44px "Courier New", monospace';
    ctx.textBaseline = 'middle';
    for (let r = 0; r < 2; r++) {
      const line = (lines[r] ?? '').slice(0, 16);
      for (let i = 0; i < line.length; i++)
        ctx.fillText(line[i], (i * W) / 16 + 6, (r * H) / 2 + H / 4 + 2);
    }
  }
  tex.needsUpdate = true;
}

/* ---- 9V battery (free-standing, snap terminals) ---- */
COMPONENT_DEFS.battery = {
  name: '9V Battery',
  freeStanding: true, // not snapped to breadboard holes
  pins: [{ name: 'p', dc: 0, dr: 0 }, { name: 'n', dc: 0, dr: 0 }],
  defaultProps: { volts: 9 },
  create(props, pinLocal) {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.45 });
    const body = shadowed(new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, 1.0), bodyMat));
    body.position.y = 1.2;
    group.add(body);
    const labelTex = makeCanvasTexture(128, 192, (ctx, W, H) => {
      ctx.fillStyle = '#b8732a';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#17181a';
      ctx.fillRect(0, 0, W, 70);
      ctx.fillStyle = '#f2e9d8';
      ctx.font = 'bold 54px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('9V', W / 2, 135);
      ctx.font = '20px sans-serif';
      ctx.fillText('ALKALINE', W / 2, 168);
    });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 2.3),
      new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.5 }));
    label.position.set(0, 1.2, 0.505);
    group.add(label);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.9),
      new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.4, metalness: 0.4 }));
    cap.position.y = 2.46;
    group.add(cap);
    // snap terminals: + small circle, - larger hex-ish
    const termP = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.14, 14), METAL);
    termP.position.set(0.35, 2.55, 0);
    const termN = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.14, 0.14, 6), METAL);
    termN.position.set(-0.35, 2.55, 0);
    group.add(termP, termN);
    const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const pickP = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.4, 10), pickMat);
    pickP.position.copy(termP.position);
    pickP.userData = { kind: 'terminal', pin: 'p' };
    const pickN = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.4, 10), pickMat);
    pickN.position.copy(termN.position);
    pickN.userData = { kind: 'terminal', pin: 'n' };
    group.add(pickP, pickN);
    return { group, terminals: { p: termP, n: termN }, picks: [pickP, pickN] };
  },
  update() {},
  terminalWorld(h, pin) {
    const v = new THREE.Vector3();
    h.terminals[pin].getWorldPosition(v);
    return v;
  },
};

/* ------------------------------------------------------------------ */
/* Wires                                                               */
/* ------------------------------------------------------------------ */

export const WIRE_COLORS = {
  red: 0xc03028, black: 0x1d1d20, yellow: 0xe0b838,
  green: 0x2f9e4f, blue: 0x2a5fc0, orange: 0xe07b24,
};

/**
 * Build a sagging wire between two world points.
 * Returns { mesh, setEnds(a, b) } — the tube is rebuilt on setEnds.
 */
export function createWireMesh(color = 'red') {
  const mat = new THREE.MeshStandardMaterial({
    color: WIRE_COLORS[color] ?? WIRE_COLORS.red, roughness: 0.55,
  });
  const group = new THREE.Group();
  let tube = null;
  const stubGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.3, 8);
  const stubA = new THREE.Mesh(stubGeo, METAL);
  const stubB = new THREE.Mesh(stubGeo, METAL);
  group.add(stubA, stubB);

  function setEnds(a, b) {
    if (tube) { group.remove(tube); tube.geometry.dispose(); }
    const dist = a.distanceTo(b);
    const lift = THREE.MathUtils.clamp(dist * 0.22, 0.35, 1.4);
    const c1 = a.clone().lerp(b, 0.28);
    c1.y = Math.max(a.y, b.y) + lift;
    const c2 = a.clone().lerp(b, 0.72);
    c2.y = Math.max(a.y, b.y) + lift * 0.8;
    const curve = new THREE.CatmullRomCurve3([a, c1, c2, b]);
    tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.035, 8), mat);
    tube.castShadow = true;
    group.add(tube);
    stubA.position.set(a.x, a.y + 0.1, a.z);
    stubB.position.set(b.x, b.y + 0.1, b.z);
  }
  const mesh = { group, setEnds, material: mat, get tube() { return tube; } };
  return mesh;
}
