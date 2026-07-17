/**
 * circuit.js — DOM-free circuit engine for the 3D circuit simulator.
 *
 * Model
 * -----
 * Nodes are strings: breadboard holes ("a12", "j7", "rail+", "railB-"),
 * Arduino header pins ("D13", "A0", "5V", "3V3", "GND", "GND2", "VIN"),
 * and component pins ("led1:anode", "bat1:p").
 *
 * A union-find merges nodes into nets using: breadboard strip/rail topology,
 * user wires, and component pin -> hole placements. A cheap nodal analysis
 * (conductance matrix + Gauss elimination with partial pivoting) solves the
 * voltage of every net each frame. Non-linear elements (LED diode drop, NPN
 * switch, floating battery source) are handled with a few fixed-point
 * iterations (state from the previous pass is used to stamp the matrix).
 *
 * This module is importable in Node (no DOM, no three.js, no avr8js).
 */

/* ------------------------------------------------------------------ */
/* Breadboard topology                                                 */
/* ------------------------------------------------------------------ */

export const BOARD_COLS = 30;
export const ROWS_TOP = ['a', 'b', 'c', 'd', 'e'];
export const ROWS_BOT = ['f', 'g', 'h', 'i', 'j'];
export const ROWS_ALL = [...ROWS_TOP, ...ROWS_BOT];
export const RAILS = ['rail+', 'rail-', 'railB+', 'railB-'];

/** Is this id a breadboard hole (strip hole or rail name)? */
export function isBoardHole(id) {
  if (RAILS.includes(id)) return true;
  const m = /^([a-j])(\d{1,2})$/.exec(id);
  if (!m) return false;
  const col = Number(m[2]);
  return col >= 1 && col <= BOARD_COLS;
}

/**
 * Strip key of a hole: all holes with the same key are one net.
 * "a12".."e12" -> "T12", "f3".."j3" -> "B3", rails map to themselves.
 */
export function stripKeyOfHole(id) {
  if (RAILS.includes(id)) return id;
  const m = /^([a-j])(\d{1,2})$/.exec(id);
  if (!m) return null;
  return (m[1] <= 'e' ? 'T' : 'B') + m[2];
}

/** All strip keys of a 30-col dual-bank breadboard plus its rails. */
export function boardStripKeys() {
  const keys = [];
  for (let c = 1; c <= BOARD_COLS; c++) keys.push('T' + c, 'B' + c);
  return keys.concat(RAILS);
}

/** All individual hole ids of the breadboard (rails collapse to one node each). */
export function boardHoleIds() {
  const ids = [];
  for (const row of ROWS_ALL) for (let c = 1; c <= BOARD_COLS; c++) ids.push(row + c);
  return ids.concat(RAILS);
}

/* ------------------------------------------------------------------ */
/* Union-Find                                                          */
/* ------------------------------------------------------------------ */

export class UnionFind {
  constructor() { this.parent = new Map(); }
  find(x) {
    let p = this.parent.get(x);
    if (p === undefined) { this.parent.set(x, x); return x; }
    if (p !== x) { p = this.find(p); this.parent.set(x, p); }
    return p;
  }
  union(a, b) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
    return ra;
  }
}

/* ------------------------------------------------------------------ */
/* Component electrical definitions                                    */
/* ------------------------------------------------------------------ */

export const LED_VF = { red: 2.0, green: 2.2, yellow: 2.1, blue: 3.0, white: 3.0 };
export const LED_RD = 5;          // dynamic resistance when on (ohm)
export const LED_BRIGHT_MA = 15;  // current for full brightness
export const LED_BURN_MA = 40;    // burn-out threshold
export const LED_REVERSE_V = 5;   // reverse breakdown
export const DIODE_VF = 0.7;
export const DIODE_RD = 2;
export const NPN_VBE = 0.7;
export const NPN_IB_ON = 50e-6;   // base current that saturates the switch
export const WIRE_G = 1 / 0.05;   // closed contact conductance
export const LEAK_G = 1e-7;       // 10 MOhm leakage to ground on floating nets

/**
 * Electrical models. Each returns branch stamps:
 *   { a, b, g, i }  -> current flowing a->b equals g*(Va-Vb) + i   (amps)
 * `comp.pins` maps pinName -> holeId|null (breadboard hole the pin sits in).
 * `comp.props` holds user-editable values (resistance, color, knob position...).
 * `comp.state` holds solved/mutable sim state (brightness, burned, conducting...).
 */
export const ELECTRICAL = {
  resistor: {
    pins: ['p1', 'p2'],
    defaultProps: { ohms: 330 },
    branches(c) { return [{ a: 'p1', b: 'p2', g: 1 / Math.max(0.1, c.props.ohms), i: 0 }]; },
  },
  led: {
    pins: ['anode', 'kathode'],
    defaultProps: { color: 'red' },
    branches(c) {
      if (c.state.burned) return [];
      const vf = LED_VF[c.props.color] ?? 2.0;
      if (c.state.on === false) return []; // off: open circuit (previous pass)
      return [{ a: 'anode', b: 'kathode', g: 1 / LED_RD, i: -vf / LED_RD }];
    },
    postSolve(c, V) {
      if (c.state.burned) { c.state.current = 0; c.state.brightness = 0; return false; }
      const va = V('anode'), vk = V('kathode');
      const vf = LED_VF[c.props.color] ?? 2.0;
      const wasOn = c.state.on !== false;
      if (vk - va > LED_REVERSE_V) {
        c.state.burned = true; c.state.current = 0; c.state.brightness = 0;
        return true; // re-solve without this LED
      }
      const on = va - vk > vf - 1e-6;
      let I = 0;
      if (on) I = Math.max(0, (va - vk - vf) / LED_RD);
      c.state.current = I;
      c.state.brightness = Math.min(1, I / (LED_BRIGHT_MA / 1000));
      if (I * 1000 > LED_BURN_MA) { c.state.burned = true; c.state.brightness = 0; return true; }
      return on !== wasOn ? (c.state.on = on, true) : false;
    },
  },
  rgbled: {
    pins: ['r', 'g', 'b', 'k'],
    defaultProps: {},
    branches(c) {
      const on = c.state.on || { r: true, g: true, b: true };
      const vf = { r: 2.0, g: 2.2, b: 3.0 };
      return ['r', 'g', 'b']
        .filter((ch) => on[ch] !== false)
        .map((ch) => ({ a: ch, b: 'k', g: 1 / LED_RD, i: -vf[ch] / LED_RD }));
    },
    postSolve(c, V) {
      const vf = { r: 2.0, g: 2.2, b: 3.0 };
      c.state.on ||= { r: true, g: true, b: true };
      c.state.current ||= { r: 0, g: 0, b: 0 };
      c.state.brightness ||= { r: 0, g: 0, b: 0 };
      let changed = false;
      for (const ch of ['r', 'g', 'b']) {
        const dv = V(ch) - V('k');
        const next = dv > vf[ch] - 1e-6;
        const current = next ? Math.max(0, (dv - vf[ch]) / LED_RD) : 0;
        c.state.current[ch] = current;
        c.state.brightness[ch] = Math.min(1, current / (LED_BRIGHT_MA / 1000));
        if (next !== c.state.on[ch]) { c.state.on[ch] = next; changed = true; }
      }
      return changed;
    },
  },
  diode: {
    pins: ['anode', 'cathode'],
    defaultProps: { model: '1N4148' },
    branches(c) {
      if (c.state.conducting === false) return [];
      return [{ a: 'anode', b: 'cathode', g: 1 / DIODE_RD, i: -DIODE_VF / DIODE_RD }];
    },
    postSolve(c, V) {
      const dv = V('anode') - V('cathode');
      const conducting = dv > DIODE_VF - 1e-6;
      c.state.voltage = dv;
      c.state.current = conducting ? Math.max(0, (dv - DIODE_VF) / DIODE_RD) : 0;
      if (conducting !== (c.state.conducting !== false)) {
        c.state.conducting = conducting;
        return true;
      }
      return false;
    },
  },
  capacitor: {
    pins: ['p', 'n'],
    defaultProps: { microfarads: 100, polarized: true },
    branches(c) {
      const dt = c.state.stepDt || 0;
      if (dt <= 0) return [];
      const C = Math.max(1e-12, Number(c.props.microfarads) * 1e-6);
      const esr = c.props.polarized ? 0.35 : 0.08;
      const g = 1 / (dt / C + esr);
      const previous = c.state.previousVoltage || 0;
      c.state.stepG = g;
      return [{ a: 'p', b: 'n', g, i: -g * previous }];
    },
  },
  button: {
    pins: ['l', 'r'],
    defaultProps: { pressed: false, latch: false },
    branches(c) { return c.props.pressed ? [{ a: 'l', b: 'r', g: WIRE_G, i: 0 }] : []; },
  },
  switch: {
    pins: ['p1', 'p2'],
    defaultProps: { closed: false },
    branches(c) { return c.props.closed ? [{ a: 'p1', b: 'p2', g: WIRE_G, i: 0 }] : []; },
  },
  pot: {
    pins: ['a', 'w', 'b'],
    defaultProps: { pos: 0.5, ohms: 10000 },
    branches(c) {
      const k = Math.min(0.999, Math.max(0.001, c.props.pos));
      const R = c.props.ohms;
      return [
        { a: 'a', b: 'w', g: 1 / Math.max(1, k * R), i: 0 },
        { a: 'w', b: 'b', g: 1 / Math.max(1, (1 - k) * R), i: 0 },
      ];
    },
  },
  ldr: {
    pins: ['p1', 'p2'],
    defaultProps: { light: 0.7 }, // 0..1 ambient light level
    branches(c) {
      const R = 500 + (100000 - 500) * (1 - Math.min(1, Math.max(0, c.props.light)));
      return [{ a: 'p1', b: 'p2', g: 1 / R, i: 0 }];
    },
  },
  npn: {
    pins: ['b', 'c', 'e'],
    defaultProps: {},
    branches(c) {
      const out = [{ a: 'b', b: 'e', g: 1 / 10, i: -NPN_VBE / 10 }]; // B-E junction
      if (c.state.conducting) out.push({ a: 'c', b: 'e', g: 1 / 5, i: 0 }); // saturated switch
      return out;
    },
    postSolve(c, V) {
      const vb = V('b'), ve = V('e');
      const ib = Math.max(0, (vb - ve - NPN_VBE) / 10);
      c.state.baseCurrent = ib;
      const conducting = ib > NPN_IB_ON;
      if (conducting !== !!c.state.conducting) { c.state.conducting = conducting; return true; }
      return false;
    },
  },
  motor: {
    pins: ['p', 'n'],
    defaultProps: {},
    branches() { return [{ a: 'p', b: 'n', g: 1 / 25, i: 0 }]; },
    postSolve(c, V) {
      const v = V('p') - V('n');
      c.state.voltage = v;
      c.state.rpm = Math.max(0, Math.min(1, v / 5)) * 3000;
      return false;
    },
  },
  buzzer: {
    pins: ['p', 'n'],
    defaultProps: {},
    branches() { return [{ a: 'p', b: 'n', g: 1 / 10000, i: 0 }]; },
    postSolve(c, V) { c.state.voltage = V('p') - V('n'); return false; },
  },
  lcd: {
    pins: ['vss', 'vdd', 'v0', 'rs', 'rw', 'en', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'a', 'k'],
    defaultProps: {},
    branches(c) {
      const out = [
        { a: 'vdd', b: 'vss', g: 1 / 1000, i: 0 },
        { a: 'v0', b: 'vss', g: 1 / 10000, i: 0 },
      ];
      for (const p of ['rs', 'rw', 'en', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'])
        out.push({ a: p, b: 'vss', g: 1 / 1e6, i: 0 });
      // backlight LED (on-board series resistor included in Rd)
      if (!c.state.blOff) out.push({ a: 'a', b: 'k', g: 1 / 100, i: -3.0 / 100 });
      return out;
    },
    postSolve(c, V) {
      const pow = V('vdd') - V('vss');
      c.state.powered = pow >= 4.0;
      const blV = V('a') - V('k');
      const on = c.state.powered && blV > 2.9;
      if (on !== !c.state.blOff) { c.state.blOff = !on; return true; }
      return false;
    },
  },
  battery: {
    pins: ['p', 'n'],
    defaultProps: { volts: 9 },
    // ideal source E in series with 1 ohm internal resistance, stamped as a
    // Norton branch: I(p->n) = g*(Vp-Vn) - g*E. The 10 MOhm net leakage gives
    // the otherwise floating loop its ground reference. Stable, no iteration.
    branches(c) {
      const E = c.props.volts ?? 9;
      return [{ a: 'p', b: 'n', g: 1, i: -E }];
    },
  },
};

/** Simple helper used by tests: LED current through a series resistor. */
export function ledCurrent(va, vk, color = 'red', rSeries = 330) {
  const vf = LED_VF[color] ?? 2.0;
  return Math.max(0, (va - vk - vf) / (rSeries + LED_RD));
}

/* ------------------------------------------------------------------ */
/* The circuit                                                         */
/* ------------------------------------------------------------------ */

let nextWireId = 1;

export class Circuit {
  constructor() {
    this.wires = [];                 // { id, a, b, color }
    this.components = new Map();     // id -> { id, type, pins:{name:holeId|null}, props, state }
    this.groundNodes = new Set(['GND', 'GND2']);
    this.fixedNodes = new Map();     // nodeId -> volts ('5V'->5, '3V3'->3.3, avr outputs)
    this.avrInputs = new Map();      // nodeId -> { pullup:boolean } (hi-z inputs)
    this.fixedNodes.set('5V', 5);
    this.fixedNodes.set('3V3', 3.3);
    this.nodeV = new Map();          // nodeId -> volts (after solve)
    this.netV = new Map();           // root -> volts
    this.shorts = [];                // detected supply shorts
    this._uf = new UnionFind();
  }

  /* ---- structure ---- */

  addWire(a, b, color = 'red') {
    const w = { id: 'w' + nextWireId++, a, b, color };
    this.wires.push(w);
    return w;
  }

  removeWire(id) {
    const i = this.wires.findIndex((w) => w.id === id);
    if (i >= 0) this.wires.splice(i, 1);
  }

  addComponent(id, type, props = {}) {
    const def = ELECTRICAL[type];
    if (!def) throw new Error('unknown component type: ' + type);
    const comp = {
      id, type,
      pins: Object.fromEntries(def.pins.map((p) => [p, null])),
      props: { ...def.defaultProps, ...props },
      state: {},
    };
    this.components.set(id, comp);
    return comp;
  }

  removeComponent(id) {
    this.components.delete(id);
    // drop wires attached to this component's pin nodes
    const prefix = id + ':';
    this.wires = this.wires.filter((w) => !w.a.startsWith(prefix) && !w.b.startsWith(prefix));
  }

  setPinHole(compId, pinName, holeId) {
    const c = this.components.get(compId);
    if (c) c.pins[pinName] = holeId;
  }

  pinNode(compId, pinName) { return compId + ':' + pinName; }

  /** Register/refresh an AVR-driven pin. Call every frame before solve(). */
  setAvrPin(nodeId, info) {
    if (info.output) {
      this.fixedNodes.set(nodeId, info.volts);
      this.avrInputs.delete(nodeId);
    } else {
      this.fixedNodes.delete(nodeId);
      this.avrInputs.set(nodeId, { pullup: !!info.pullup });
    }
  }

  /** Remove all transient burn states (LED burnout etc.). */
  resetState() {
    for (const c of this.components.values()) c.state = {};
  }

  clear() {
    this.wires = [];
    this.components.clear();
    this.nodeV.clear();
    this.netV.clear();
    this.shorts = [];
  }

  /* ---- net building ---- */

  rebuildNets() {
    const uf = new UnionFind();
    // breadboard strips: every hole unions with its strip key
    for (const hole of boardHoleIds()) uf.union(hole, stripKeyOfHole(hole));
    // wires
    for (const w of this.wires) uf.union(w.a, w.b);
    // component pins union with the hole they sit in
    for (const c of this.components.values()) {
      for (const [pinName, hole] of Object.entries(c.pins)) {
        const node = this.pinNode(c.id, pinName);
        if (hole) uf.union(node, hole);
        else uf.find(node); // ensure standalone node exists
      }
    }
    // make sure fixed/ground/avr-input nodes exist even with nothing attached
    for (const n of this.groundNodes) uf.find(n);
    for (const n of this.fixedNodes.keys()) uf.find(n);
    for (const n of this.avrInputs.keys()) uf.find(n);
    this._uf = uf;
    return uf;
  }

  netOf(nodeId) { return this._uf.find(nodeId); }

  /* ---- solver ---- */

  /**
   * Solve all net voltages. Returns Map nodeId -> volts (also stored as
   * this.nodeV). Non-linear component states settle within a few iterations.
   */
  solve(dt = 0) {
    // Capacitors use a backward-Euler companion model. A zero dt is a
    // topology-only solve (used by net mapping), so capacitors remain open.
    for (const c of this.components.values()) {
      if (c.type === 'capacitor') c.state.stepDt = dt > 0 ? Math.max(1e-5, Math.min(0.1, dt)) : 0;
    }
    const uf = this.rebuildNets();
    this.shorts = [];

    // collect all roots
    const roots = new Map(); // root -> { index, fixed, volts }
    const rootOf = (n) => uf.find(n);
    const ensure = (n) => {
      const r = rootOf(n);
      if (!roots.has(r)) roots.set(r, { fixed: false, volts: 0, idx: -1 });
      return r;
    };

    // grounds
    let groundRoot = null;
    for (const g of this.groundNodes) {
      const r = ensure(g);
      if (groundRoot === null) groundRoot = r;
    }

    // fixed nodes (sources); a root may become fixed
    const fixedV = new Map(); // root -> volts
    const setFixed = (node, v) => {
      const r = ensure(node);
      if (r === groundRoot) {
        if (Math.abs(v) > 0.5) this.shorts.push({ a: node, b: 'GND' });
        return;
      }
      if (fixedV.has(r) && Math.abs(fixedV.get(r) - v) > 0.5) {
        this.shorts.push({ a: node, b: 'supply' });
        return;
      }
      fixedV.set(r, v);
    };
    for (const [node, v] of this.fixedNodes) setFixed(node, v);

    // component branches reference pin nodes; ensure roots exist
    for (const c of this.components.values())
      for (const p of Object.keys(c.pins)) ensure(this.pinNode(c.id, p));

    // build list of floating (unknown) roots
    const assignIndices = () => {
      let n = 0;
      for (const [r, info] of roots) {
        if (r === groundRoot || fixedV.has(r)) info.idx = -1;
        else info.idx = n++;
      }
      return n;
    };

    const V = (c) => (pin) => {
      const r = rootOf(this.pinNode(c.id, pin));
      if (r === groundRoot) return 0;
      if (fixedV.has(r)) return fixedV.get(r);
      return lastV.get(r) ?? 0;
    };

    let lastV = new Map();
    const maxIter = 6;
    for (let iter = 0; iter < maxIter; iter++) {
      const N = assignIndices();
      const G = new Float64Array(N * N);
      const rhs = new Float64Array(N);

      const stamp = (nodeA, nodeB, g, i) => {
        const ra = rootOf(nodeA), rb = rootOf(nodeB);
        if (ra === rb) return;
        const ia = roots.get(ra)?.idx ?? -1;
        const ib = roots.get(rb)?.idx ?? -1;
        const vfa = ra === groundRoot ? 0 : fixedV.get(ra);
        const vfb = rb === groundRoot ? 0 : fixedV.get(rb);
        if (ia >= 0) {
          G[ia * N + ia] += g;
          rhs[ia] -= i;
          if (vfb !== undefined) rhs[ia] += g * vfb;
        }
        if (ib >= 0) {
          G[ib * N + ib] += g;
          rhs[ib] += i;
          if (vfa !== undefined) rhs[ib] += g * vfa;
        }
        if (ia >= 0 && ib >= 0) { G[ia * N + ib] -= g; G[ib * N + ia] -= g; }
      };

      // component branches
      for (const c of this.components.values()) {
        const def = ELECTRICAL[c.type];
        if (!def.branches) continue;
        for (const br of def.branches(c)) {
          if (br.g <= 0) continue;
          stamp(this.pinNode(c.id, br.a), this.pinNode(c.id, br.b), br.g, br.i ?? 0);
        }
      }
      // AVR hi-z inputs / pull-ups
      for (const [node, info] of this.avrInputs) {
        const r = rootOf(node);
        const idx = roots.get(r)?.idx ?? -1;
        if (idx < 0) continue;
        if (info.pullup) {
          G[idx * N + idx] += 1 / 35000;
          rhs[idx] += 5 / 35000;
        }
      }
      // leakage to keep matrix non-singular
      for (let k = 0; k < N; k++) G[k * N + k] += LEAK_G;

      const x = N > 0 ? gaussSolve(G, rhs, N) : new Float64Array(0);
      const newV = new Map();
      for (const [r, info] of roots) {
        if (r === groundRoot) newV.set(r, 0);
        else if (fixedV.has(r)) newV.set(r, fixedV.get(r));
        else newV.set(r, x[info.idx]);
      }

      // convergence / non-linear state update
      let maxDelta = 0;
      for (const [r, v] of newV) maxDelta = Math.max(maxDelta, Math.abs(v - (lastV.get(r) ?? 0)));
      lastV = newV;
      let stateChanged = false;
      for (const c of this.components.values()) {
        const def = ELECTRICAL[c.type];
        if (def.postSolve) stateChanged = def.postSolve(c, V(c)) || stateChanged;
      }
      if (!stateChanged && maxDelta < 1e-6) break;
    }

    // publish per-node voltages
    this.netV = lastV;
    this.nodeV = new Map();
    const publish = (node) => {
      const r = rootOf(node);
      this.nodeV.set(node, lastV.get(r) ?? 0);
    };
    for (const hole of boardHoleIds()) publish(hole);
    for (const n of this.groundNodes) publish(n);
    for (const n of this.fixedNodes.keys()) publish(n);
    for (const n of this.avrInputs.keys()) publish(n);
    for (const c of this.components.values())
      for (const p of Object.keys(c.pins)) publish(this.pinNode(c.id, p));
    for (const w of this.wires) { publish(w.a); publish(w.b); }

    // Commit capacitor history only after the non-linear solve has settled;
    // otherwise each fixed-point pass would accidentally advance time.
    if (dt > 0) {
      for (const c of this.components.values()) {
        if (c.type !== 'capacitor') continue;
        const vp = this.voltageOf(this.pinNode(c.id, 'p'));
        const vn = this.voltageOf(this.pinNode(c.id, 'n'));
        const voltage = vp - vn;
        const previous = c.state.previousVoltage || 0;
        c.state.current = (c.state.stepG || 0) * (voltage - previous);
        c.state.voltage = voltage;
        c.state.reverseWarning = !!c.props.polarized && voltage < -0.8;
        c.state.previousVoltage = voltage;
      }
    }
    return this.nodeV;
  }

  /** Voltage of a node (hole / arduino pin / component pin). */
  voltageOf(nodeId) { return this.nodeV.get(nodeId) ?? 0; }

  /** All node ids belonging to the same net as nodeId. */
  netNodes(nodeId) {
    const r = this.netOf(nodeId);
    const out = [];
    for (const n of this.nodeV.keys()) if (this.netOf(n) === r) out.push(n);
    return out;
  }
}

/* ------------------------------------------------------------------ */
/* Gaussian elimination with partial pivoting                          */
/* ------------------------------------------------------------------ */

export function gaussSolve(G, b, N) {
  for (let col = 0; col < N; col++) {
    let piv = col;
    for (let r = col + 1; r < N; r++)
      if (Math.abs(G[r * N + col]) > Math.abs(G[piv * N + col])) piv = r;
    if (piv !== col) {
      for (let k = col; k < N; k++) {
        const t = G[col * N + k]; G[col * N + k] = G[piv * N + k]; G[piv * N + k] = t;
      }
      const t = b[col]; b[col] = b[piv]; b[piv] = t;
    }
    const d = G[col * N + col];
    if (Math.abs(d) < 1e-20) continue; // singular row: leave as-is (leakage prevents this)
    for (let r = col + 1; r < N; r++) {
      const f = G[r * N + col] / d;
      if (f === 0) continue;
      for (let k = col; k < N; k++) G[r * N + k] -= f * G[col * N + k];
      b[r] -= f * b[col];
    }
  }
  const x = new Float64Array(N);
  for (let r = N - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < N; k++) s -= G[r * N + k] * x[k];
    const d = G[r * N + r];
    x[r] = Math.abs(d) < 1e-20 ? 0 : s / d;
  }
  return x;
}
