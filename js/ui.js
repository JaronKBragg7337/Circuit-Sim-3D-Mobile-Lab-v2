/**
 * ui.js — palette, editor interaction (place/move/delete/wire), preset
 * loading, serial monitor, properties panel, status bar, hover net
 * highlight, audio feedback. The App class ties the 3D scene, the circuit
 * engine and the AVR runner together; main.js calls app.frame(dt) per rAF.
 */

import * as THREE from 'three';
import { holePos, offsetHole, BOARD_TOP_Y } from './board.js';
import { COMPONENT_DEFS, createWireMesh, WIRE_COLORS } from './components.js';
import { isBoardHole, RAILS } from './circuit.js';
import { ARDUINO_PINS } from './avr.js';
import { PRESETS } from './presets.js';

const COMP_PREFIX = {
  led: 'led', resistor: 'r', button: 'btn', switch: 'sw', pot: 'pot', ldr: 'ldr',
  npn: 'q', motor: 'mot', buzzer: 'buz', lcd: 'lcd', battery: 'bat',
  rgbled: 'rgb', diode: 'd', capacitor: 'c',
};

const PALETTE_META = {
  led:        { category: 'Output', icon: '●', description: 'Single-color indicator' },
  rgbled:     { category: 'Output', icon: '◉', description: 'Mixed-color, four-lead LED' },
  resistor:   { category: 'Basic', icon: 'Ω', description: 'Limits current' },
  diode:      { category: 'Basic', icon: '▷|', description: 'One-way current path' },
  capacitor:  { category: 'Basic', icon: '▮▯', description: 'Stores electrical charge' },
  button:     { category: 'Input', icon: '↧', description: 'Momentary contact' },
  switch:     { category: 'Input', icon: '⌁', description: 'Latching contact' },
  pot:        { category: 'Input', icon: '◒', description: 'Adjustable voltage divider' },
  ldr:        { category: 'Input', icon: '☼', description: 'Light-sensitive resistor' },
  npn:        { category: 'Control', icon: 'T', description: '2N2222 transistor switch' },
  motor:      { category: 'Output', icon: 'M', description: 'Animated DC motor' },
  buzzer:     { category: 'Output', icon: '♪', description: 'Frequency-aware sounder' },
  lcd:        { category: 'Display', icon: '▤', description: 'Live 16×2 character LCD' },
  battery:    { category: 'Power', icon: '9V', description: 'Free-standing DC source' },
};

const STORAGE = {
  autosave: 'circuit-sim.autosave.v2',
  projects: 'circuit-sim.projects.v2',
};

const DISCLAIMER =
  'Firmware is pre-compiled AVR machine code executed by a real ATmega328P ' +
  'emulator (avr8js). Client-side C++ compile isn\'t possible in a static ' +
  'page — edit for reference; pick the preset that matches your wiring.';

/* ------------------------------------------------------------------ */
/* WebAudio feedback                                                   */
/* ------------------------------------------------------------------ */

class AudioEngine {
  constructor() { this.ctx = null; }
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      // buzzer voice
      this.buzzOsc = this.ctx.createOscillator();
      this.buzzOsc.type = 'square';
      this.buzzGain = this.ctx.createGain();
      this.buzzGain.gain.value = 0;
      this.buzzOsc.connect(this.buzzGain).connect(this.master);
      this.buzzOsc.start();
      // motor voice (filtered noise)
      const len = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.motorSrc = this.ctx.createBufferSource();
      this.motorSrc.buffer = buf;
      this.motorSrc.loop = true;
      this.motorFilter = this.ctx.createBiquadFilter();
      this.motorFilter.type = 'lowpass';
      this.motorFilter.frequency.value = 400;
      this.motorGain = this.ctx.createGain();
      this.motorGain.gain.value = 0;
      this.motorSrc.connect(this.motorFilter).connect(this.motorGain).connect(this.master);
      this.motorSrc.start();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }
  setBuzzer(freq) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (freq > 0) {
      this.buzzOsc.frequency.setTargetAtTime(freq, t, 0.01);
      this.buzzGain.gain.setTargetAtTime(0.06, t, 0.02);
    } else {
      this.buzzGain.gain.setTargetAtTime(0, t, 0.03);
    }
  }
  setMotor(level, rpm) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.motorGain.gain.setTargetAtTime(Math.min(0.08, level * 0.08), t, 0.1);
    this.motorFilter.frequency.setTargetAtTime(200 + level * 900, t, 0.1);
    this.motorSrc.playbackRate.setTargetAtTime(0.5 + (rpm / 3000) * 1.5, t, 0.1);
  }
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */

export class App {
  constructor({ scene3d, board, circuit, runner, firmware }) {
    this.scene3d = scene3d;
    this.board = board;
    this.circuit = circuit;
    this.runner = runner;
    this.firmware = firmware;
    this.audio = new AudioEngine();

    this.components = new Map(); // id -> handle
    this.wires = new Map();      // wireId -> { wire, mesh, aRef, bRef }
    this.mode = 'select';        // select | place | wire | delete
    this.placeType = null;
    this.placeRot = 0;
    this.ghost = null;
    this.wireStart = null;       // ref
    this.wirePreview = null;
    this.wireColor = 'red';
    this.selected = null;        // { kind:'comp'|'wire', id }
    this.dragging = null;
    this._counters = {};
    this._inputLevels = new Map();
    this._lcdShadow = { rs: 0, en: 0, rw: 0, d: 0 };
    this._lcdMap = null;         // lcd pin -> arduino pin id
    this._lcdDirty = true;
    this._statusT = 0;
    this.currentPreset = null;
    this.currentFirmwareKey = null;
    this.moveArmed = null;
    this._restoring = false;
    this._history = [];
    this._future = [];
    this._autosaveT = 0;

    this._grabDom();
    this._buildPalette();
    this._bindTopbar();
    this._bindCanvas();
    this._bindKeys();
    this._renderSavedProjects();
    this._updateHistoryButtons();

    runner.onSerialByte = (b) => this.serialWrite(b);
    runner.onPortBit = (pinId, level) => this._onAvrPinEdge(pinId, level);
    runner.getADCVoltage = (ch) => {
      const v = this.circuit.voltageOf('A' + ch);
      return Math.max(0, Math.min(5, v));
    };
  }

  /* ---------------------------- DOM ---------------------------- */

  _grabDom() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      canvas: $('scene'),
      palette: $('palette'),
      codepanel: $('codepanel'),
      code: $('code'),
      codeNote: $('code-note'),
      codeTitle: $('code-title'),
      runBtn: $('btn-run'),
      resetBtn: $('btn-reset'),
      presetSel: $('preset-select'),
      speed: $('speed'),
      speedVal: $('speed-val'),
      serialToggle: $('btn-serial-toggle'),
      paletteToggle: $('btn-palette-toggle'),
      codeToggle: $('btn-code-toggle'),
      serial: $('serial'),
      serialOut: $('serial-out'),
      serialIn: $('serial-in'),
      serialSend: $('serial-send'),
      serialClear: $('serial-clear'),
      serialCollapse: $('serial-collapse'),
      stTime: $('st-time'),
      stCps: $('st-cps'),
      stNet: $('st-net'),
      stMsg: $('st-msg'),
      props: $('props'),
      projectPanel: $('projectpanel'),
      projectToggle: $('btn-project-toggle'),
      projectName: $('project-name'),
      projectImport: $('project-import'),
      savedProjects: $('saved-projects'),
      autosaveNote: $('autosave-note'),
      undo: $('btn-undo'),
      redo: $('btn-redo'),
      menuUndo: $('btn-menu-undo'),
      menuRedo: $('btn-menu-redo'),
      speedMobile: $('speed-mobile'),
      speedMobileVal: $('speed-mobile-val'),
      touchTarget: $('touch-target'),
    };
    this.el.codeNote.textContent = 'Note: ' + DISCLAIMER;
  }

  _buildPalette() {
    const pal = this.el.palette;
    pal.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'palette-head';
    head.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="palette-title-row">
        <h2>Components</h2>
        <button class="sheet-close" data-close-panel="palette" aria-label="Close component browser">×</button>
      </div>
      <input class="palette-search" type="search" placeholder="Search parts…" aria-label="Search components">
    `;
    pal.appendChild(head);
    const content = document.createElement('div');
    pal.appendChild(content);

    const mkBtn = (label, cls, fn, title, meta = null) => {
      const b = document.createElement('button');
      b.className = 'pal-btn ' + (cls || '');
      if (meta) {
        const icon = document.createElement('span');
        icon.className = 'pal-icon';
        icon.textContent = meta.icon;
        const copy = document.createElement('span');
        copy.className = 'pal-copy';
        copy.innerHTML = `<span class="pal-name"></span><span class="pal-desc"></span>`;
        copy.querySelector('.pal-name').textContent = label;
        copy.querySelector('.pal-desc').textContent = meta.description;
        b.append(icon, copy);
      } else {
        const copy = document.createElement('span');
        copy.className = 'pal-name';
        copy.textContent = label;
        b.appendChild(copy);
      }
      if (title) b.title = title;
      b.addEventListener('click', fn);
      return b;
    };

    const categories = ['Basic', 'Input', 'Control', 'Output', 'Display', 'Power'];
    const componentButtons = [];
    for (const category of categories) {
      const section = document.createElement('section');
      section.className = 'palette-category';
      section.dataset.category = category;
      const heading = document.createElement('h3');
      heading.className = 'palette-section-title';
      heading.textContent = category;
      const grid = document.createElement('div');
      grid.className = 'palette-grid';
      for (const [type, def] of Object.entries(COMPONENT_DEFS)) {
        const meta = { ...(PALETTE_META[type] || {}), category: def.category || PALETTE_META[type]?.category || 'Basic', description: def.description || PALETTE_META[type]?.description || '' };
        if (meta.category !== category) continue;
        const b = mkBtn(def.name, '', () => this.startPlace(type), `Place ${def.name}`, meta);
        b.dataset.search = `${def.name} ${meta.description} ${category}`.toLowerCase();
        componentButtons.push(b);
        grid.appendChild(b);
      }
      if (grid.children.length) {
        section.append(heading, grid);
        content.appendChild(section);
      }
    }

    const tools = document.createElement('section');
    tools.className = 'palette-category';
    tools.innerHTML = '<h3 class="palette-section-title">Tools</h3>';
    const toolGrid = document.createElement('div');
    toolGrid.className = 'palette-grid';
    this.wireBtn = mkBtn('Wire mode', 'tool', () => {
      this.setMode(this.mode === 'wire' ? 'select' : 'wire');
      if (this.mode === 'wire' && this._isMobile()) this._closeSheets();
    }, 'Draw wires (tap two holes or pins)', { icon: '⌁', description: 'Connect two holes or pins' });
    this.delBtn = mkBtn('Delete mode', 'tool', () => {
      this.setMode(this.mode === 'delete' ? 'select' : 'delete');
      if (this.mode === 'delete' && this._isMobile()) this._closeSheets();
    }, 'Tap parts or wires to delete', { icon: '×', description: 'Remove parts or wires' });
    toolGrid.append(this.wireBtn, this.delBtn);
    tools.appendChild(toolGrid);
    content.appendChild(tools);

    // wire color row
    const row = document.createElement('div');
    row.className = 'wire-colors';
    for (const name of Object.keys(WIRE_COLORS)) {
      const sw = document.createElement('button');
      sw.className = 'wire-color' + (name === this.wireColor ? ' active' : '');
      sw.style.background = '#' + WIRE_COLORS[name].toString(16).padStart(6, '0');
      sw.title = name;
      sw.addEventListener('click', () => {
        this.wireColor = name;
        row.querySelectorAll('.wire-color').forEach((e) => e.classList.remove('active'));
        sw.classList.add('active');
      });
      row.appendChild(sw);
    }
    tools.appendChild(row);

    const search = head.querySelector('.palette-search');
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const b of componentButtons) b.hidden = !!q && !b.dataset.search.includes(q);
      for (const section of content.querySelectorAll('.palette-category')) {
        if (section === tools) continue;
        const any = [...section.querySelectorAll('.pal-btn')].some((b) => !b.hidden);
        section.hidden = !any;
      }
    });
  }

  _isMobile() { return window.matchMedia('(max-width: 820px)').matches; }

  _closeSheets(except = null) {
    if (!this._isMobile()) {
      if (!except) this.el.projectPanel.classList.remove('open');
      return;
    }
    for (const el of [this.el.palette, this.el.codepanel, this.el.serial, this.el.projectPanel, this.el.props]) {
      if (el !== except) el.classList.remove('open');
    }
  }

  _openSheet(el) {
    if (!el) return;
    if (this._isMobile()) this._closeSheets(el);
    el.classList.add('open');
  }

  _toggleSheet(el) {
    if (!el) return;
    const open = el.classList.contains('open');
    if (open) el.classList.remove('open');
    else this._openSheet(el);
  }

  _showTouchTarget(text, ms = 1800) {
    const el = this.el.touchTarget;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._touchTargetT);
    this._touchTargetT = setTimeout(() => el.classList.remove('show'), ms);
  }

  _bindTopbar() {
    this.el.runBtn.addEventListener('click', () => this.setRunning(!this.runner.running));
    this.el.resetBtn.addEventListener('click', () => this.resetSim());
    this.el.presetSel.addEventListener('change', () => {
      if (this.el.presetSel.value) this.loadPreset(this.el.presetSel.value);
    });
    this.el.speed.addEventListener('input', () => {
      this.runner.speed = Number(this.el.speed.value);
      this.el.speedVal.textContent = this.runner.speed.toFixed(2).replace(/0$/, '') + 'x';
      this.el.speedMobile.value = this.el.speed.value;
      this.el.speedMobileVal.textContent = this.el.speedVal.textContent;
    });
    this.el.speedMobile.addEventListener('input', () => {
      this.runner.speed = Number(this.el.speedMobile.value);
      const label = this.runner.speed.toFixed(2).replace(/0$/, '') + 'x';
      this.el.speedMobileVal.textContent = label;
      this.el.speed.value = this.el.speedMobile.value;
      this.el.speedVal.textContent = label;
    });
    this.el.serialToggle.addEventListener('click', () => this._toggleSheet(this.el.serial));
    this.el.paletteToggle.addEventListener('click', () => this._toggleSheet(this.el.palette));
    this.el.codeToggle.addEventListener('click', () => this._toggleSheet(this.el.codepanel));
    this.el.projectToggle.addEventListener('click', () => this._toggleSheet(this.el.projectPanel));
    this.el.serialClear.addEventListener('click', () => { this.el.serialOut.textContent = ''; });
    this.el.serialCollapse.addEventListener('click', () => this.el.serial.classList.remove('open'));
    document.querySelectorAll('[data-close-panel]').forEach((b) => b.addEventListener('click', () => {
      document.getElementById(b.dataset.closePanel)?.classList.remove('open');
    }));
    document.getElementById('btn-open-serial').addEventListener('click', () => this._openSheet(this.el.serial));
    document.getElementById('btn-open-code').addEventListener('click', () => this._openSheet(this.el.codepanel));
    document.getElementById('btn-menu-reset').addEventListener('click', () => {
      this.resetSim();
      this._closeSheets();
    });
    this.el.undo.addEventListener('click', () => this.undo());
    this.el.redo.addEventListener('click', () => this.redo());
    this.el.menuUndo.addEventListener('click', () => this.undo());
    this.el.menuRedo.addEventListener('click', () => this.redo());
    document.getElementById('btn-save-project').addEventListener('click', () => this.saveNamedProject());
    document.getElementById('btn-export-project').addEventListener('click', () => this.exportProject());
    this.el.projectImport.addEventListener('change', (e) => this.importProjectFile(e.target.files?.[0]));
    const send = () => {
      const s = this.el.serialIn.value;
      this.el.serialIn.value = '';
      for (const ch of s) this.runner.sendSerial(ch.charCodeAt(0));
      this.runner.sendSerial(13);
    };
    this.el.serialSend.addEventListener('click', send);
    this.el.serialIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    // populate preset dropdown
    for (const p of PRESETS) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      this.el.presetSel.appendChild(opt);
    }
  }

  setRunning(on) {
    if (!this.runner.cpu) {
      this.runner.running = false;
      this.el.runBtn.textContent = 'DC live';
      this.el.runBtn.classList.add('active');
      this.el.runBtn.disabled = true;
      return;
    }
    this.el.runBtn.disabled = false;
    this.runner.running = on;
    this.el.runBtn.textContent = on ? 'Pause' : 'Run';
    this.el.runBtn.classList.toggle('active', on);
  }

  resetSim() {
    if (this.currentPreset?.firmware) {
      this.runner.loadFirmware(this.firmware[this.currentPreset.firmware]);
    }
    this.circuit.resetState();
    for (const h of this.components.values()) {
      h.smoked = false;
      if (h.smoke) { h.group.remove(h.smoke); h.smoke = null; }
      if (h.decoder) h.decoder.reset();
    }
    this._lcdShadow = { rs: 0, en: 0, rw: 0, d: 0 };
    this._inputLevels.clear();
    this.toast('Simulation reset.');
  }

  toast(msg, ms = 2600) {
    this.el.stMsg.textContent = msg;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { this.el.stMsg.textContent = ''; }, ms);
  }

  serialWrite(byte) {
    const out = this.el.serialOut;
    out.textContent += String.fromCharCode(byte);
    if (out.textContent.length > 30000) out.textContent = out.textContent.slice(-20000);
    out.scrollTop = out.scrollHeight;
  }

  /* --------------------- persistence / history --------------------- */

  serializeProject() {
    const parts = [];
    for (const h of this.components.values()) {
      const comp = this.circuit.components.get(h.id);
      if (!comp) continue;
      parts.push({
        type: h.type,
        id: h.id,
        at: Array.isArray(h.anchor) ? [...h.anchor] : h.anchor,
        rot: h.rot,
        props: { ...comp.props },
      });
    }
    const wires = [...this.wires.values()].map((w) => ({
      a: { ...w.aRef }, b: { ...w.bRef }, color: w.wire.color,
    }));
    return {
      format: 'circuit-sim-3d',
      version: 2,
      name: this.el.projectName.value.trim() || 'My circuit',
      presetId: this.currentPreset?.id || null,
      firmware: this.currentFirmwareKey,
      running: !!this.runner.running,
      parts,
      wires,
      camera: {
        position: this.scene3d.camera.position.toArray(),
        target: this.scene3d.controls.target.toArray(),
      },
    };
  }

  _validateProject(data) {
    if (!data || data.format !== 'circuit-sim-3d' || !Array.isArray(data.parts) || !Array.isArray(data.wires))
      throw new Error('This is not a Circuit Sim 3D project file.');
    if (Number(data.version) > 2) throw new Error('This circuit was saved by a newer simulator version.');
    if (data.parts.length > 250 || data.wires.length > 600) throw new Error('This circuit is too large to load safely.');
    for (const part of data.parts) {
      if (!COMPONENT_DEFS[part.type] || typeof part.id !== 'string')
        throw new Error(`Unknown component in project: ${part.type || 'missing type'}`);
    }
    return data;
  }

  applyProject(raw, { resetHistory = true, announce = true } = {}) {
    const data = this._validateProject(typeof raw === 'string' ? JSON.parse(raw) : raw);
    this._restoring = true;
    try {
      this.clearBoard();
      this.currentPreset = PRESETS.find((p) => p.id === data.presetId) || null;
      this.currentFirmwareKey = data.firmware && this.firmware[data.firmware] ? data.firmware : null;
      for (const part of data.parts)
        this.addComponent(part.type, part.at, Number(part.rot) || 0, { ...(part.props || {}) }, part.id);
      for (const w of data.wires) {
        const aRef = typeof w.a === 'string' ? { id: w.a } : { ...w.a };
        const bRef = typeof w.b === 'string' ? { id: w.b } : { ...w.b };
        if (aRef.id && bRef.id) this.addWire(aRef, bRef, w.color || 'red');
      }
      if (this.currentFirmwareKey) {
        const fw = this.firmware[this.currentFirmwareKey];
        this.runner.loadFirmware(fw);
        this.el.code.value = fw.source;
        this.el.codeTitle.textContent = fw.name;
        this.setRunning(data.running !== false);
      } else {
        this.runner.cpu = null;
        this.currentFirmwareKey = null;
        this.el.code.value = '// This circuit is pure DC — no firmware is loaded.';
        this.el.codeTitle.textContent = data.name || 'Custom circuit';
        this.setRunning(false);
      }
      this.el.projectName.value = String(data.name || 'My circuit').slice(0, 60);
      this.el.presetSel.value = this.currentPreset?.id || '';
      if (Array.isArray(data.camera?.position) && data.camera.position.length === 3)
        this.scene3d.camera.position.fromArray(data.camera.position);
      if (Array.isArray(data.camera?.target) && data.camera.target.length === 3)
        this.scene3d.controls.target.fromArray(data.camera.target);
      this.scene3d.controls.update();
      this._lcdDirty = true;
      this.select(null);
    } finally {
      this._restoring = false;
    }
    if (resetHistory) this._historyReset();
    this._queueAutosave();
    if (announce) this.toast(`Loaded ${data.name || 'circuit'}.`);
    return true;
  }

  _historyReset() {
    this._history = [JSON.stringify(this.serializeProject())];
    this._future = [];
    this._updateHistoryButtons();
    this._queueAutosave();
  }

  _historyCommit() {
    if (this._restoring) return;
    this.currentPreset = null;
    this.el.presetSel.value = '';
    const json = JSON.stringify(this.serializeProject());
    if (this._history[this._history.length - 1] !== json) {
      this._history.push(json);
      if (this._history.length > 50) this._history.shift();
      this._future = [];
    }
    this._updateHistoryButtons();
    this._queueAutosave();
  }

  _updateHistoryButtons() {
    const canUndo = this._history.length > 1;
    const canRedo = this._future.length > 0;
    for (const b of [this.el.undo, this.el.menuUndo]) if (b) b.disabled = !canUndo;
    for (const b of [this.el.redo, this.el.menuRedo]) if (b) b.disabled = !canRedo;
  }

  undo() {
    if (this._history.length <= 1) return;
    const current = this._history.pop();
    this._future.push(current);
    this.applyProject(this._history[this._history.length - 1], { resetHistory: false, announce: false });
    this._updateHistoryButtons();
    this.toast('Undid last change.');
  }

  redo() {
    if (!this._future.length) return;
    const next = this._future.pop();
    this._history.push(next);
    this.applyProject(next, { resetHistory: false, announce: false });
    this._updateHistoryButtons();
    this.toast('Redid change.');
  }

  _queueAutosave() {
    clearTimeout(this._autosaveT);
    this._autosaveT = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE.autosave, JSON.stringify(this.serializeProject()));
        this.el.autosaveNote.textContent = 'Saved automatically on this device.';
      } catch {
        this.el.autosaveNote.textContent = 'Autosave is unavailable in this browser.';
      }
    }, 180);
  }

  restoreAutosave() {
    try {
      const raw = localStorage.getItem(STORAGE.autosave);
      if (!raw) return false;
      this.applyProject(raw, { resetHistory: true, announce: false });
      this.toast('Restored your last circuit.');
      return true;
    } catch {
      try { localStorage.removeItem(STORAGE.autosave); } catch {}
      return false;
    }
  }

  _readSavedProjects() {
    try {
      const items = JSON.parse(localStorage.getItem(STORAGE.projects) || '[]');
      return Array.isArray(items) ? items : [];
    } catch { return []; }
  }

  saveNamedProject() {
    const state = this.serializeProject();
    const name = state.name.trim() || 'My circuit';
    state.name = name;
    const items = this._readSavedProjects();
    const existing = items.find((x) => String(x.name).toLowerCase() === name.toLowerCase());
    const entry = { id: existing?.id || String(Date.now()), name, updatedAt: new Date().toISOString(), state };
    const next = [entry, ...items.filter((x) => x.id !== entry.id)].slice(0, 30);
    try {
      localStorage.setItem(STORAGE.projects, JSON.stringify(next));
      this._renderSavedProjects();
      this.toast(`Saved ${name}.`);
    } catch {
      this.toast('Could not save in this browser.');
    }
  }

  _renderSavedProjects() {
    const host = this.el.savedProjects;
    if (!host) return;
    host.innerHTML = '';
    const items = this._readSavedProjects();
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'saved-empty';
      empty.textContent = 'No named circuits yet.';
      host.appendChild(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'saved-row';
      const load = document.createElement('button');
      load.className = 'project-btn saved-load';
      const date = item.updatedAt ? new Date(item.updatedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '';
      load.innerHTML = '<strong></strong><span></span>';
      load.querySelector('strong').textContent = item.name;
      load.querySelector('span').textContent = date;
      load.addEventListener('click', () => this.applyProject(item.state));
      const del = document.createElement('button');
      del.className = 'project-btn saved-delete';
      del.textContent = '×';
      del.title = `Delete ${item.name}`;
      del.addEventListener('click', () => {
        if (!window.confirm(`Delete the saved circuit “${item.name}”?`)) return;
        const remaining = this._readSavedProjects().filter((x) => x.id !== item.id);
        localStorage.setItem(STORAGE.projects, JSON.stringify(remaining));
        this._renderSavedProjects();
      });
      row.append(load, del);
      host.appendChild(row);
    }
  }

  exportProject() {
    const data = this.serializeProject();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = data.name.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'circuit';
    a.href = url;
    a.download = `${safe}.circuit.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    this.toast('Circuit exported.');
  }

  async importProjectFile(file) {
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('Project file is too large.');
      this.applyProject(await file.text());
    } catch (err) {
      this.toast(err?.message || 'Could not import that circuit.');
    } finally {
      this.el.projectImport.value = '';
    }
  }

  /* --------------------- component / wire management --------------------- */

  _nextId(type) {
    const p = COMP_PREFIX[type] || type;
    let n = (this._counters[p] || 0) + 1;
    while (this.components.has(p + n) || this.circuit.components.has(p + n)) n++;
    this._counters[p] = n;
    return p + n;
  }

  /**
   * Add a component. `at` = anchor hole id (breadboard parts) or [x, z]
   * (free-standing parts like the battery). Returns the handle or null.
   */
  addComponent(type, at, rot = 0, props = {}, id = null) {
    const def = COMPONENT_DEFS[type];
    if (!def) return null;
    id = id || this._nextId(type);
    const comp = this.circuit.addComponent(id, type, props);
    let anchorPos, pinLocal = {};
    if (def.freeStanding) {
      anchorPos = new THREE.Vector3(at[0], 0, at[1]);
    } else {
      anchorPos = holePos(at);
      if (!anchorPos) { this.circuit.removeComponent(id); return null; }
      for (const p of def.pins) {
        const h = offsetHole(at, p.dc, p.dr, rot);
        if (!h) {
          this.circuit.removeComponent(id);
          this.toast('Does not fit there.');
          return null;
        }
        comp.pins[p.name] = h;
        const hp = holePos(h);
        pinLocal[p.name] = new THREE.Vector3(hp.x - anchorPos.x, 0, hp.z - anchorPos.z);
      }
    }
    const handle = def.create(comp.props, pinLocal);
    handle.id = id;
    handle.type = type;
    handle.anchor = at;
    handle.rot = rot;
    handle.def = def;
    handle.group.position.set(anchorPos.x, 0, anchorPos.z);
    if (def.freeStanding) handle.group.rotation.y = rot * Math.PI / 2;
    handle.group.userData = { kind: 'component', id };
    handle.group.traverse((o) => { o.userData.compId = id; });
    if (handle.picks) for (const pk of handle.picks) pk.userData.compId = id;
    this.scene3d.scene.add(handle.group);
    this.components.set(id, handle);
    this._lcdDirty = true;
    return handle;
  }

  removeComponent(id) {
    const h = this.components.get(id);
    if (!h) return;
    this.scene3d.scene.remove(h.group);
    this.components.delete(id);
    this.circuit.removeComponent(id);
    // remove wire meshes whose endpoints lived on this component's terminals
    for (const [wid, w] of [...this.wires])
      if (w.aRef.id.startsWith(id + ':') || w.bRef.id.startsWith(id + ':')) this.removeWire(wid);
    if (this.selected?.kind === 'comp' && this.selected.id === id) this.select(null);
    this._lcdDirty = true;
  }

  /** Rebuild the 3D handle in place (used when a prop changes the look). */
  rebuildComponent(id) {
    const h = this.components.get(id);
    if (!h) return;
    const comp = this.circuit.components.get(id);
    const props = { ...comp.props };
    const at = h.anchor, rot = h.rot;
    this.removeComponent(id);
    this.addComponent(h.type, at, rot, props, id);
  }

  posOfRef(ref) {
    if (!ref) return null;
    if (ref.id.includes(':')) {
      const [cid, pin] = ref.id.split(':');
      const h = this.components.get(cid);
      if (h && h.def.terminalWorld) return h.def.terminalWorld(h, pin);
      return null;
    }
    return this.board.posOfNode(ref.id, ref.col);
  }

  addWire(aRef, bRef, color = 'red') {
    if (aRef.id === bRef.id && aRef.col === bRef.col) return null;
    const wire = this.circuit.addWire(aRef.id, bRef.id, color);
    const mesh = createWireMesh(color);
    const pa = this.posOfRef(aRef), pb = this.posOfRef(bRef);
    mesh.setEnds(pa, pb);
    mesh.group.userData = { kind: 'wire', id: wire.id };
    if (mesh.tube) mesh.tube.userData = { kind: 'wire', id: wire.id };
    this.scene3d.scene.add(mesh.group);
    this.wires.set(wire.id, { wire, mesh, aRef, bRef });
    this._lcdDirty = true;
    return wire;
  }

  removeWire(id) {
    const w = this.wires.get(id);
    if (!w) return;
    this.scene3d.scene.remove(w.mesh.group);
    this.wires.delete(id);
    this.circuit.removeWire(id);
    if (this.selected?.kind === 'wire' && this.selected.id === id) this.select(null);
    this._lcdDirty = true;
  }

  clearBoard() {
    for (const id of [...this.components.keys()]) this.removeComponent(id);
    for (const id of [...this.wires.keys()]) this.removeWire(id);
    this._counters = {};
    this.cancelWire();
    this.cancelPlace();
    this.select(null);
  }

  /* ----------------------------- presets ----------------------------- */

  loadPreset(id) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    this.clearBoard();
    this.currentPreset = p;
    this.currentFirmwareKey = p.firmware || null;
    for (const part of p.parts)
      this.addComponent(part.type, part.at, part.rot ?? 0, { ...(part.props || {}) }, part.id);
    for (const w of p.wires) {
      const aRef = this._presetRef(w.a, w.b);
      const bRef = this._presetRef(w.b, w.a);
      if (aRef && bRef) this.addWire(aRef, bRef, w.color || 'red');
    }
    // firmware + code panel
    if (p.firmware) {
      const fw = this.firmware[p.firmware];
      this.runner.loadFirmware(fw);
      this.el.code.value = fw.source;
      this.el.codeTitle.textContent = fw.name;
    } else {
      this.runner.cpu = null;
      this.runner.running = false;
      this.el.code.value = '// This preset is pure DC — no firmware involved.\n// The 9V battery powers the circuit directly.';
      this.el.codeTitle.textContent = p.name;
    }
    this.el.codeNote.textContent = 'Note: ' + DISCLAIMER + (p.notes ? '\n\nCircuit: ' + p.notes : '');
    // fresh LCD state for the new firmware
    for (const h of this.components.values()) if (h.decoder) h.decoder.reset();
    this._lcdShadow = { rs: 0, en: 0, rw: 0, d: 0 };
    this._inputLevels.clear();
    this.setRunning(!!p.firmware);
    if (p.id === 'serial') this._openSheet(this.el.serial);
    this.el.presetSel.value = p.id;
    this.el.projectName.value = p.name;
    try { history.replaceState(null, '', '#preset=' + p.id); } catch {}
    this.toast('Loaded preset: ' + p.name);
    if (!this._restoring) this._historyReset();
  }

  /** Build a ref for a preset endpoint; rail endpoints get a sensible column. */
  _presetRef(id, otherId) {
    if (RAILS.includes(id)) {
      const m = /^[a-j](\d{1,2})$/.exec(otherId || '');
      return { id, col: m ? Number(m[1]) : 15 };
    }
    return { id };
  }

  /* ----------------------------- modes ----------------------------- */

  setMode(mode) {
    this.mode = mode;
    this.cancelWire();
    if (mode !== 'place') this.cancelPlace();
    this.wireBtn.classList.toggle('active', mode === 'wire');
    this.delBtn.classList.toggle('active', mode === 'delete');
    this.el.canvas.style.cursor = mode === 'wire' ? 'crosshair' : mode === 'delete' ? 'not-allowed' : '';
  }

  startPlace(type) {
    this.placeType = type;
    this.placeRot = 0;
    this.setMode('place');
    this._makeGhost();
    if (this._isMobile()) {
      this._closeSheets();
      this._showTouchTarget(`Tap a breadboard hole to place ${COMPONENT_DEFS[type].name}`);
    }
  }

  _makeGhost() {
    this.cancelPlace(false);
    const def = COMPONENT_DEFS[this.placeType];
    const props = { ...def.defaultProps };
    let pinLocal = {};
    if (!def.freeStanding) {
      for (const p of def.pins)
        pinLocal[p.name] = new THREE.Vector3(p.dc * 0.28, 0, p.dr * 0.28);
    }
    const h = def.create(props, pinLocal);
    h.group.traverse((o) => {
      if (o.material) {
        o.material = o.material.clone();
        o.material.transparent = true;
        o.material.opacity = 0.5;
        o.material.depthWrite = false;
      }
    });
    this.ghost = h;
    this.ghostPinsOk = false;
    this.scene3d.scene.add(h.group);
  }

  cancelPlace(clearType = true) {
    if (this.ghost) {
      this.scene3d.scene.remove(this.ghost.group);
      this.ghost = null;
    }
    if (clearType) this.placeType = null;
  }

  cancelWire() {
    this.wireStart = null;
    if (this.wirePreview) {
      this.scene3d.scene.remove(this.wirePreview.group);
      this.wirePreview = null;
    }
  }

  select(sel) {
    if (!sel || sel.id !== this.moveArmed) this.moveArmed = null;
    this.selected = sel;
    this._renderProps();
  }

  /* ----------------------------- picking ----------------------------- */

  _pickTargets() {
    const t = [...this.board.pickTargets];
    for (const h of this.components.values()) {
      t.push(h.group);
      if (h.picks) t.push(...h.picks);
    }
    for (const w of this.wires.values()) if (w.mesh.tube) t.push(w.mesh.tube);
    return t;
  }

  /** Classify a raycast hit into an actionable pick object. */
  _classify(hit) {
    if (!hit) return null;
    let o = hit.object;
    // battery terminal?
    if (o.userData.kind === 'terminal')
      return { kind: 'terminal', id: o.userData.compId + ':' + o.userData.pin, compId: o.userData.compId };
    // arduino pin?
    if (o.userData.kind === 'arduinoPin')
      return { kind: 'pin', id: o.userData.pinId };
    // wire?
    if (o.userData.kind === 'wire')
      return { kind: 'wire', id: o.userData.id };
    // component body?
    let cur = o;
    while (cur) {
      if (cur.userData.kind === 'component') return { kind: 'component', id: cur.userData.id };
      cur = cur.parent;
    }
    // board top?
    if (o === this.board.topPlane) {
      const ref = this.board.holeFromPoint(hit.point);
      if (ref) return { kind: 'hole', ref };
      return { kind: 'bench', point: hit.point };
    }
    return null;
  }

  _pick(x, y) {
    const hit = this.scene3d.pick(x, y, this._pickTargets());
    return this._classify(hit);
  }

  /** Ref from a connectable pick (hole / arduino pin / terminal). */
  _refOfPick(pick) {
    if (!pick) return null;
    if (pick.kind === 'hole') return pick.ref;
    if (pick.kind === 'pin') return { id: pick.id };
    if (pick.kind === 'terminal') return { id: pick.id };
    return null;
  }

  _bindCanvas() {
    const cv = this.el.canvas;
    cv.addEventListener('pointerdown', (e) => this._onDown(e));
    cv.addEventListener('pointermove', (e) => this._onMove(e));
    window.addEventListener('pointerup', (e) => this._onUp(e));
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const pick = this._pick(e.clientX, e.clientY);
      let changed = false;
      if (pick?.kind === 'component') { this.removeComponent(pick.id); changed = true; }
      else if (pick?.kind === 'wire') { this.removeWire(pick.id); changed = true; }
      else this.cancelWire();
      if (changed) this._historyCommit();
    });
    cv.addEventListener('wheel', () => { this.audio.ensure(); }, { passive: true });
  }

  _bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        let changed = false;
        if (this.selected?.kind === 'comp') { this.removeComponent(this.selected.id); changed = true; }
        else if (this.selected?.kind === 'wire') { this.removeWire(this.selected.id); changed = true; }
        if (changed) this._historyCommit();
      } else if (e.key === 'Escape') {
        this.cancelWire();
        this.cancelPlace();
        this.setMode('select');
        this.select(null);
      } else if (e.key === 'r' || e.key === 'R') {
        if (this.mode === 'place') { this.placeRot = (this.placeRot + 1) % 4; }
        else if (this.selected?.kind === 'comp') {
          const h = this.components.get(this.selected.id);
          if (h && !h.def.freeStanding) this.rebuildComponentRot(h, (h.rot + 1) % 4);
        }
      }
    });
  }

  rebuildComponentRot(h, rot) {
    const comp = this.circuit.components.get(h.id);
    const props = { ...comp.props };
    const at = h.anchor, type = h.type, id = h.id;
    this.removeComponent(id);
    this.addComponent(type, at, rot, props, id);
    this._historyCommit();
  }

  _onDown(e) {
    if (e.button !== 0) return;
    this.audio.ensure();
    const pick = this._pick(e.clientX, e.clientY);

    if (this.mode === 'place') {
      this._updateGhostAnchor(e.clientX, e.clientY); // touch: no prior move event
      if (this.ghostAnchor) {
        const def = COMPONENT_DEFS[this.placeType];
        const at = def.freeStanding ? this.ghostAnchor : this.ghostAnchor.id;
        const h = this.addComponent(this.placeType, at, this.placeRot, {});
        if (h) {
          this.toast(def.name + ' placed.');
          this._historyCommit();
          if (!e.shiftKey) { this.cancelPlace(); this.setMode('select'); }
        }
      }
      return;
    }

    if (this.mode === 'wire') {
      const ref = this._refOfPick(pick);
      if (ref) {
        if (!this.wireStart) {
          this.wireStart = ref;
          this.wirePreview = createWireMesh(this.wireColor);
          const p = this.posOfRef(ref);
          this.wirePreview.setEnds(p, p.clone().add(new THREE.Vector3(0, 0.001, 0)));
          this.scene3d.scene.add(this.wirePreview.group);
          this._showTouchTarget(`${ref.id} selected — tap the destination`);
        } else {
          const w = this.addWire(this.wireStart, ref, this.wireColor);
          if (w) { this.toast('Wire added.'); this._historyCommit(); }
          this.cancelWire();
        }
      } else this.cancelWire();
      return;
    }

    if (this.mode === 'delete') {
      let changed = false;
      if (pick?.kind === 'component') { this.removeComponent(pick.id); changed = true; }
      else if (pick?.kind === 'wire') { this.removeWire(pick.id); changed = true; }
      if (changed) this._historyCommit();
      return;
    }

    // select mode
    if (pick?.kind === 'component') {
      const h = this.components.get(pick.id);
      this.select({ kind: 'comp', id: pick.id });
      if (h.type === 'button') {
        this.circuit.components.get(h.id).props.pressed = true;
        this.dragging = { kind: 'button', id: h.id };
      } else if (h.type === 'switch') {
        const c = this.circuit.components.get(h.id);
        c.props.closed = !c.props.closed;
        this._historyCommit();
      } else if (h.type === 'pot') {
        this.dragging = { kind: 'pot', id: h.id, y0: e.clientY, pos0: this.circuit.components.get(h.id).props.pos, changed: false };
        this.scene3d.controls.enabled = false;
      } else {
        // On touch, the first tap selects without accidentally moving the
        // part. The Move action in the bottom sheet arms an intentional drag.
        if (e.pointerType === 'touch' && this.moveArmed !== h.id) {
          this.dragging = null;
        } else {
          this.dragging = { kind: 'move', id: h.id, changed: false };
          this.moveArmed = null;
          this.scene3d.controls.enabled = false;
        }
      }
    } else if (pick?.kind === 'wire') {
      this.select({ kind: 'wire', id: pick.id });
    } else {
      this.select(null);
    }
  }

  _updateGhostAnchor(x, y) {
    const def = COMPONENT_DEFS[this.placeType];
    if (!this.ghost) return;
    this.ghost.group.rotation.y = -this.placeRot * Math.PI / 2;
    if (def.freeStanding) {
      const p = this._benchPoint(x, y);
      if (p) {
        this.ghost.group.position.set(p.x, 0, p.z);
        this.ghostAnchor = [p.x, p.z];
      }
      return;
    }
    const hit = this.scene3d.pick(x, y, [this.board.topPlane]);
    const ref = hit && this.board.holeFromPoint(hit.point);
    if (ref && !RAILS.includes(ref.id)) {
      let ok = true;
      for (const p of def.pins) if (!offsetHole(ref.id, p.dc, p.dr, this.placeRot)) { ok = false; break; }
      const pos = holePos(ref.id);
      this.ghost.group.position.set(pos.x, 0, pos.z);
      this.ghost.group.visible = ok;
      this.ghostAnchor = ok ? ref : null;
    } else {
      this.ghostAnchor = null;
      const p = this._benchPoint(x, y);
      this.ghost.group.visible = !!p;
      if (p) this.ghost.group.position.set(p.x, 0, p.z);
    }
  }

  _onMove(e) {
    const x = e.clientX, y = e.clientY;
    // ghost follow
    if (this.mode === 'place' && this.ghost) {
      this._updateGhostAnchor(x, y);
      return;
    }
    // wire preview
    if (this.wireStart && this.wirePreview) {
      const a = this.posOfRef(this.wireStart);
      const pick = this._pick(x, y);
      const ref = this._refOfPick(pick);
      const b = ref ? this.posOfRef(ref) : (this._benchPoint(x, y) || a);
      if (a && b) this.wirePreview.setEnds(a, b);
      return;
    }
    // drags
    if (this.dragging) {
      const d = this.dragging;
      if (d.kind === 'pot') {
        const comp = this.circuit.components.get(d.id);
        const next = Math.min(1, Math.max(0, d.pos0 + (d.y0 - y) * 0.006));
        if (Math.abs(next - comp.props.pos) > 1e-6) d.changed = true;
        comp.props.pos = next;
        this._renderProps();
      } else if (d.kind === 'move') {
        const h = this.components.get(d.id);
        if (h.def.freeStanding) {
          const p = this._benchPoint(x, y);
          if (p) {
            if (h.group.position.distanceToSquared(new THREE.Vector3(p.x, 0, p.z)) > 1e-8) d.changed = true;
            h.group.position.set(p.x, 0, p.z);
            h.anchor = [p.x, p.z];
            this._refreshTerminalWires(h.id);
          }
        } else {
          const hit = this.scene3d.pick(x, y, [this.board.topPlane]);
          const ref = hit && this.board.holeFromPoint(hit.point);
          if (ref && !RAILS.includes(ref.id)) {
            let ok = true;
            for (const p of h.def.pins) if (!offsetHole(ref.id, p.dc, p.dr, h.rot)) { ok = false; break; }
            if (ok && ref.id !== h.anchor) {
              d.changed = true;
              h.anchor = ref.id;
              const comp = this.circuit.components.get(h.id);
              for (const p of h.def.pins) comp.pins[p.name] = offsetHole(ref.id, p.dc, p.dr, h.rot);
              const pos = holePos(ref.id);
              h.group.position.set(pos.x, 0, pos.z);
            }
          }
        }
      }
      return;
    }
    // hover: net highlight + voltage readout
    this._hover(x, y);
  }

  _onUp() {
    const completed = this.dragging;
    if (this.dragging?.kind === 'button') {
      const comp = this.circuit.components.get(this.dragging.id);
      if (comp && !comp.props.latch) comp.props.pressed = false;
    }
    if (this.dragging && this.dragging.kind !== 'button') this.scene3d.controls.enabled = true;
    this.dragging = null;
    if ((completed?.kind === 'move' || completed?.kind === 'pot') && completed.changed) this._historyCommit();
  }

  _benchPoint(x, y) {
    const ray = this.scene3d.rayFromClient(x, y);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const out = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, out) ? out : null;
  }

  _refreshTerminalWires(compId) {
    for (const w of this.wires.values()) {
      if (w.aRef.id.startsWith(compId + ':') || w.bRef.id.startsWith(compId + ':')) {
        const pa = this.posOfRef(w.aRef), pb = this.posOfRef(w.bRef);
        if (pa && pb) w.mesh.setEnds(pa, pb);
      }
    }
  }

  _hover(x, y) {
    const pick = this._pick(x, y);
    let nodeId = null, col;
    if (pick) {
      if (pick.kind === 'hole') { nodeId = pick.ref.id; col = pick.ref.col; }
      else if (pick.kind === 'pin' || pick.kind === 'terminal') nodeId = pick.id;
      else if (pick.kind === 'wire') {
        const w = this.wires.get(pick.id);
        nodeId = w?.aRef.id; col = w?.aRef.col;
      }
    }
    if (nodeId && this.circuit.nodeV.size) {
      const v = this.circuit.voltageOf(nodeId);
      this.el.stNet.textContent = `net ${nodeId}: ${v.toFixed(2)} V`;
      const nodes = this.circuit.netNodes(nodeId);
      const refs = [];
      for (const n of nodes) {
        if (isBoardHole(n)) {
          if (RAILS.includes(n)) for (let c = 1; c <= 30; c += 2) refs.push({ id: n, col: c });
          else refs.push({ id: n });
        } else if (ARDUINO_PINS[n] || /^(5V|3V3|GND2?|VIN|RST|AREF)$/.test(n)) {
          refs.push({ id: n });
        }
      }
      this.board.highlight(refs);
    } else {
      this.el.stNet.textContent = '';
      this.board.clearHighlight();
    }
  }

  /* ------------------------- properties panel ------------------------- */

  _renderProps() {
    const p = this.el.props;
    if (!this.selected) { p.classList.remove('open'); p.innerHTML = ''; return; }
    this._openSheet(p);
    p.innerHTML = '';
    const title = document.createElement('h3');
    p.appendChild(title);
    const close = document.createElement('button');
    close.className = 'props-close';
    close.textContent = '×';
    close.addEventListener('click', () => this.select(null));
    p.appendChild(close);

    if (this.selected.kind === 'wire') {
      const w = this.wires.get(this.selected.id);
      if (!w) { this.select(null); return; }
      title.textContent = 'Wire';
      const row = document.createElement('label');
      row.textContent = 'Color ';
      const sel = document.createElement('select');
      for (const name of Object.keys(WIRE_COLORS)) {
        const o = document.createElement('option');
        o.value = name; o.textContent = name;
        sel.appendChild(o);
      }
      sel.value = w.wire.color;
      sel.addEventListener('change', () => {
        w.wire.color = sel.value;
        w.mesh.material.color.setHex(WIRE_COLORS[sel.value]);
        this._historyCommit();
      });
      row.appendChild(sel);
      p.appendChild(row);
      this._propsDeleteButton(p, () => { this.removeWire(this.selected.id); this._historyCommit(); });
      return;
    }

    const h = this.components.get(this.selected.id);
    if (!h) { this.select(null); return; }
    const comp = this.circuit.components.get(h.id);
    title.textContent = h.def.name;
    const sub = document.createElement('div');
    sub.className = 'props-sub';
    sub.textContent = h.def.freeStanding ? 'on the workbench' : 'at ' + h.anchor;
    p.appendChild(sub);

    const addRow = (label, input) => {
      const row = document.createElement('label');
      row.className = 'props-row';
      const span = document.createElement('span');
      span.textContent = label;
      row.appendChild(span);
      row.appendChild(input);
      p.appendChild(row);
    };

    if (h.type === 'led') {
      const sel = document.createElement('select');
      for (const c of ['red', 'green', 'yellow', 'blue']) {
        const o = document.createElement('option'); o.value = o.textContent = c; sel.appendChild(o);
      }
      sel.value = comp.props.color;
      sel.addEventListener('change', () => { comp.props.color = sel.value; this.rebuildComponent(h.id); this._historyCommit(); });
      addRow('Color', sel);
    }
    if (h.type === 'resistor') {
      const sel = document.createElement('select');
      for (const r of [100, 220, 330, 1000, 4700, 10000]) {
        const o = document.createElement('option');
        o.value = r; o.textContent = r >= 1000 ? r / 1000 + ' kΩ' : r + ' Ω';
        sel.appendChild(o);
      }
      sel.value = String(comp.props.ohms);
      sel.addEventListener('change', () => { comp.props.ohms = Number(sel.value); this.rebuildComponent(h.id); this._historyCommit(); });
      addRow('Value', sel);
    }
    if (h.type === 'pot') {
      const s = document.createElement('input');
      s.type = 'range'; s.min = '0'; s.max = '1'; s.step = '0.01';
      s.value = String(comp.props.pos);
      s.addEventListener('input', () => { comp.props.pos = Number(s.value); });
      s.addEventListener('change', () => this._historyCommit());
      addRow('Wiper', s);
    }
    if (h.type === 'ldr') {
      const s = document.createElement('input');
      s.type = 'range'; s.min = '0'; s.max = '1'; s.step = '0.01';
      s.value = String(comp.props.light);
      s.addEventListener('input', () => { comp.props.light = Number(s.value); });
      s.addEventListener('change', () => this._historyCommit());
      addRow('Light', s);
    }
    if (h.type === 'button') {
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = comp.props.latch;
      c.addEventListener('change', () => { comp.props.latch = c.checked; if (!c.checked) comp.props.pressed = false; this._historyCommit(); });
      addRow('Latch mode', c);
    }
    if (h.type === 'switch') {
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = comp.props.closed;
      c.addEventListener('change', () => { comp.props.closed = c.checked; this._historyCommit(); });
      addRow('Closed', c);
    }
    if (h.type === 'capacitor') {
      const sel = document.createElement('select');
      for (const value of [1, 10, 47, 100, 470, 1000]) {
        const o = document.createElement('option');
        o.value = value; o.textContent = value >= 1000 ? `${value / 1000} mF` : `${value} µF`;
        sel.appendChild(o);
      }
      sel.value = String(comp.props.microfarads);
      sel.addEventListener('change', () => {
        comp.props.microfarads = Number(sel.value);
        this.rebuildComponent(h.id);
        this._historyCommit();
      });
      addRow('Capacitance', sel);
      this._appendReadout(p, [
        ['Voltage', `${(comp.state.voltage || 0).toFixed(2)} V`],
        ['Current', `${((comp.state.current || 0) * 1000).toFixed(2)} mA`],
      ]);
      if (comp.state.reverseWarning) {
        const warning = document.createElement('div');
        warning.className = 'props-info';
        warning.style.color = 'var(--danger)';
        warning.textContent = 'Polarity warning: this electrolytic capacitor is reverse biased.';
        p.appendChild(warning);
      }
    }
    if (h.type === 'diode') {
      this._appendReadout(p, [
        ['Forward drop', `${(comp.state.voltage || 0).toFixed(2)} V`],
        ['Current', `${((comp.state.current || 0) * 1000).toFixed(2)} mA`],
      ]);
    }
    if (h.type === 'rgbled') {
      const cur = comp.state.current || {};
      this._appendReadout(p, [
        ['Red', `${((cur.r || 0) * 1000).toFixed(1)} mA`],
        ['Green', `${((cur.g || 0) * 1000).toFixed(1)} mA`],
        ['Blue', `${((cur.b || 0) * 1000).toFixed(1)} mA`],
      ]);
    }
    if (h.type === 'battery') {
      const info = document.createElement('div');
      info.className = 'props-info';
      info.textContent = comp.props.volts + ' V alkaline';
      p.appendChild(info);
    }
    if (!h.def.freeStanding) {
      const move = document.createElement('button');
      move.className = 'props-btn mobile-only';
      move.textContent = 'Move component';
      move.addEventListener('click', () => {
        this.moveArmed = h.id;
        p.classList.remove('open');
        this._showTouchTarget(`Drag ${h.def.name} to a new hole`);
      });
      p.appendChild(move);
      const rot = document.createElement('button');
      rot.className = 'props-btn';
      rot.textContent = 'Rotate 90°';
      rot.addEventListener('click', () => this.rebuildComponentRot(h, (h.rot + 1) % 4));
      p.appendChild(rot);
    }
    this._propsDeleteButton(p, () => { this.removeComponent(h.id); this._historyCommit(); });
  }

  _appendReadout(parent, entries) {
    const box = document.createElement('div');
    box.className = 'props-readout';
    for (const [label, value] of entries) {
      const item = document.createElement('div');
      item.className = 'props-meter';
      item.dataset.readout = label;
      const l = document.createElement('span'); l.textContent = label;
      const v = document.createElement('strong'); v.textContent = value;
      item.append(l, v);
      box.appendChild(item);
    }
    parent.appendChild(box);
  }

  _refreshPropsReadouts() {
    if (this.selected?.kind !== 'comp') return;
    const h = this.components.get(this.selected.id);
    const comp = h && this.circuit.components.get(h.id);
    if (!h || !comp) return;
    for (const item of this.el.props.querySelectorAll('[data-readout]')) {
      const out = item.querySelector('strong');
      if (!out) continue;
      const key = item.dataset.readout;
      if (h.type === 'capacitor') {
        if (key === 'Voltage') out.textContent = `${(comp.state.voltage || 0).toFixed(2)} V`;
        if (key === 'Current') out.textContent = `${((comp.state.current || 0) * 1000).toFixed(2)} mA`;
      } else if (h.type === 'diode') {
        if (key === 'Forward drop') out.textContent = `${(comp.state.voltage || 0).toFixed(2)} V`;
        if (key === 'Current') out.textContent = `${((comp.state.current || 0) * 1000).toFixed(2)} mA`;
      } else if (h.type === 'rgbled') {
        const cur = comp.state.current || {};
        if (key === 'Red') out.textContent = `${((cur.r || 0) * 1000).toFixed(1)} mA`;
        if (key === 'Green') out.textContent = `${((cur.g || 0) * 1000).toFixed(1)} mA`;
        if (key === 'Blue') out.textContent = `${((cur.b || 0) * 1000).toFixed(1)} mA`;
      }
    }
  }

  _propsDeleteButton(p, fn) {
    const b = document.createElement('button');
    b.className = 'props-btn danger';
    b.textContent = 'Delete';
    b.addEventListener('click', fn);
    p.appendChild(b);
  }

  /* --------------------- AVR <-> circuit bridging --------------------- */

  _rebuildLcdMap() {
    // needs a built netlist (netOf/nodeV); cheap, runs only on changes
    this.circuit.solve();
    this._lcdMap = null;
    for (const h of this.components.values()) {
      if (h.type !== 'lcd') continue;
      const comp = this.circuit.components.get(h.id);
      const map = { handle: h, rs: null, en: null, d: new Array(8).fill(null) };
      for (const pinName of Object.keys(comp.pins)) {
        const nodes = this.circuit.netNodes(this.circuit.pinNode(h.id, pinName));
        const avr = nodes.find((n) => ARDUINO_PINS[n]);
        if (!avr) continue;
        if (pinName === 'rs') map.rs = avr;
        else if (pinName === 'en') map.en = avr;
        else if (/^d[0-7]$/.test(pinName)) map.d[Number(pinName[1])] = avr;
      }
      this._lcdMap = map;
    }
    this._lcdDirty = false;
  }

  _onAvrPinEdge(pinId, level) {
    const m = this._lcdMap;
    if (!m) return;
    const s = this._lcdShadow;
    let touched = false;
    if (pinId === m.rs) { s.rs = level; touched = true; }
    if (pinId === m.en) { s.en = level; touched = true; }
    for (let i = 0; i < 8; i++) {
      if (pinId === m.d[i]) {
        s.d = (s.d & ~(1 << i)) | (level << i);
        touched = true;
      }
    }
    if (touched) m.handle.decoder.setPins(s);
  }

  _avrPinOfCompPin(comp, pinName) {
    const nodes = this.circuit.netNodes(this.circuit.pinNode(comp.id, pinName));
    return nodes.find((n) => ARDUINO_PINS[n]) || null;
  }

  _updateAudio() {
    if (!this.audio.ctx) return;
    let buzzFreq = 0, rpm = 0;
    for (const h of this.components.values()) {
      const comp = this.circuit.components.get(h.id);
      if (h.type === 'buzzer') {
        const pinId = this._avrPinOfCompPin(comp, 'p');
        const rep = pinId ? this._lastReport?.get(pinId) : null;
        if (rep && rep.freq >= 20 && rep.freq <= 8000) {
          buzzFreq = rep.freq;
        } else if (Math.abs(comp.state.voltage ?? 0) > 3) {
          buzzFreq = 2000;
        }
      } else if (h.type === 'motor') {
        rpm = Math.max(rpm, comp.state.rpm ?? 0);
      }
    }
    this.audio.setBuzzer(buzzFreq);
    this.audio.setMotor(rpm / 3000, rpm);
  }

  /* ----------------------------- per-frame ----------------------------- */

  frame(dt) {
    dt = Math.min(dt, 0.1);
    const r = this.runner;
    // LCD pin mapping must be ready before any stepping: firmware starts
    // toggling EN immediately and dropped edges would corrupt the init.
    if (this._lcdDirty) this._rebuildLcdMap();
    if (r.cpu && r.running) r.stepWall(dt);

    let report = null;
    if (r.cpu) {
      report = r.pinReport();
      for (const [pinId, info] of report) {
        // fast toggling pins feed the solver their duty-averaged voltage
        const volts = info.freq > 25 ? info.duty * 5 : info.level * 5;
        this.circuit.setAvrPin(pinId, { output: info.output, volts, pullup: info.pullup });
      }
    } else {
      for (const pinId of Object.keys(ARDUINO_PINS))
        this.circuit.setAvrPin(pinId, { output: false, pullup: false });
    }
    this._lastReport = report;

    this.circuit.solve(dt);

    if (report) {
      for (const [pinId, info] of report) {
        if (info.output) continue;
        const v = this.circuit.voltageOf(pinId);
        const prev = this._inputLevels.get(pinId) ?? false;
        let lvl = prev;
        if (v > 2.6) lvl = true;
        else if (v < 1.9) lvl = false;
        this._inputLevels.set(pinId, lvl);
        r.setPinLevel(pinId, lvl);
      }
    }

    for (const h of this.components.values()) {
      const comp = this.circuit.components.get(h.id);
      if (comp) h.def.update(h, comp, dt);
    }
    this._updateAudio();

    this._statusT += dt;
    if (this._statusT > 0.2) {
      this._statusT = 0;
      this.el.stTime.textContent = 't = ' + r.simTime.toFixed(2) + ' s';
      this.el.stCps.textContent = r.cpu && r.running
        ? (r.cyclesPerSecond / 1e6).toFixed(1) + ' MHz' + (r.speed < 1 ? ` (${r.speed}x)` : '')
        : (r.cpu ? 'paused' : 'no firmware');
      if (this.circuit.shorts.length)
        this.toast('Warning: short between supply nets!');
      this._refreshPropsReadouts();
    }
  }
}
