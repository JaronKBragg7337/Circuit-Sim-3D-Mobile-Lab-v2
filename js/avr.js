/**
 * avr.js — ATmega328P emulation runner (avr8js) for the circuit simulator.
 *
 * DOM-free: it imports avr8js through the bare specifier 'avr8js' (resolved
 * by the import map in index.html in the browser, or by node_modules when
 * used from Node) plus the local ADC peripheral and hex parser.
 *
 * The runner owns the CPU, GPIO ports B/C/D, timers 0/1/2, USART0 and the
 * custom ADC peripheral. It records every output-pin edge (with cycle
 * stamps) so the app can derive per-pin level, PWM duty cycle and toggling
 * frequency — used for LED PWM averaging and the buzzer's tone detector.
 */

import {
  CPU, avrInstruction, AVRIOPort, AVRUSART, AVRTimer,
  portBConfig, portCConfig, portDConfig,
  usart0Config, timer0Config, timer1Config, timer2Config,
} from 'avr8js';
import { ADCPeripheral } from './adc-peripheral.mjs';
import { intelHexToUint16Array } from './hexparse.mjs';

export const F_CPU = 16_000_000;

/** Arduino pin id -> { port: 'B'|'C'|'D', bit } */
export const ARDUINO_PINS = {};
for (let i = 0; i <= 7; i++) ARDUINO_PINS['D' + i] = { port: 'D', bit: i };
for (let i = 8; i <= 13; i++) ARDUINO_PINS['D' + i] = { port: 'B', bit: i - 8 };
for (let i = 0; i <= 5; i++) ARDUINO_PINS['A' + i] = { port: 'C', bit: i };

const PORT_DATA_ADDR = { B: 0x25, C: 0x28, D: 0x2b }; // PORTx data-space addrs
const DDR_DATA_ADDR = { B: 0x24, C: 0x27, D: 0x2a };

/** Sliding window (cycles) for duty/frequency measurement: ~0.3 s. */
const STAT_WINDOW = 4_800_000;
const MAX_EDGES = 900;

export class AVRRunner {
  /**
   * @param {(byte:number)=>void} [onSerialByte] USART TX hook
   */
  constructor({ onSerialByte } = {}) {
    this.onSerialByte = onSerialByte || null;
    this.getADCVoltage = () => 0; // (channel) -> volts, set by the app
    this.running = false;
    this.speed = 1;
    this.cpu = null;
    this.edges = new Map();  // pinId -> [{ c, l }] (c = cycle, l = level)
    this.pinLevel = new Map(); // pinId -> last known output level
    this._debt = 0;
    this._budget = 400_000;  // adaptive per-frame cycle budget
    this.cyclesPerSecond = 0;
    this._cpsWindow = [];
    this._inputCache = new Map();
  }

  /** Load an Intel HEX image and (re)initialise the whole MCU. */
  loadHex(hexText) {
    const words = intelHexToUint16Array(hexText);
    this.cpu = new CPU(new Uint16Array(words));
    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portC = new AVRIOPort(this.cpu, portCConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    this.timer0 = new AVRTimer(this.cpu, timer0Config);
    this.timer1 = new AVRTimer(this.cpu, timer1Config);
    this.timer2 = new AVRTimer(this.cpu, timer2Config);
    this.usart = new AVRUSART(this.cpu, usart0Config, F_CPU);
    this.usart.onByteTransmit = (b) => this.onSerialByte && this.onSerialByte(b);
    this.adc = new ADCPeripheral(this.cpu, (ch) => this.getADCVoltage(ch));
    this.edges.clear();
    this.pinLevel.clear();
    this._inputCache.clear();
    this._debt = 0;
    const hook = (portName, port) => {
      port.addListener((value, oldValue) => {
        const diff = value ^ oldValue;
        if (!diff) return;
        for (let bit = 0; bit < 8; bit++) {
          if (!((diff >> bit) & 1)) continue;
          const pinId = this._pinIdOf(portName, bit);
          if (!pinId) continue;
          const l = (value >> bit) & 1;
          this.pinLevel.set(pinId, l);
          let arr = this.edges.get(pinId);
          if (!arr) { arr = []; this.edges.set(pinId, arr); }
          arr.push({ c: this.cpu.cycles, l });
          if (arr.length > MAX_EDGES) arr.splice(0, arr.length - MAX_EDGES);
          if (this.onPortBit) this.onPortBit(pinId, l);
        }
      });
    };
    hook('B', this.portB); hook('C', this.portC); hook('D', this.portD);
  }

  _pinIdOf(portName, bit) {
    if (portName === 'D') return 'D' + bit;
    if (portName === 'B') return bit <= 5 ? 'D' + (8 + bit) : null;
    if (portName === 'C') return bit <= 5 ? 'A' + bit : null;
    return null;
  }

  reset() {
    if (this.cpu) {
      const hex = this._lastHex;
      if (hex) this.loadHex(hex);
    }
    this._debt = 0;
  }

  /** Remember the hex so reset() can reload. Called by the app. */
  loadFirmware(fwEntry) {
    this._lastHex = fwEntry.hex;
    this.loadHex(fwEntry.hex);
  }

  /**
   * Advance the emulation to match wall-clock time.
   * @param {number} dtWall seconds since last call
   * @returns {number} cycles executed this call
   */
  stepWall(dtWall) {
    if (!this.cpu || !this.running) return 0;
    const cpu = this.cpu;
    this._debt = Math.min(this._debt + dtWall * F_CPU * this.speed, F_CPU * 0.25);
    let budget = Math.min(this._debt, this._budget);
    if (budget < 1) return 0;
    const t0 = now();
    let ran = 0;
    while (ran < budget) {
      const batch = Math.min(8192, budget - ran);
      for (let i = 0; i < batch; i++) { avrInstruction(cpu); cpu.tick(); }
      ran += batch;
      if (now() - t0 > 7) break; // wall-time guard
    }
    this._debt = Math.max(0, this._debt - ran);
    // adapt the per-frame budget toward a ~6 ms step cost
    const took = now() - t0;
    if (took > 8) this._budget = Math.max(60_000, this._budget * 0.75);
    else if (took < 4) this._budget = Math.min(1_500_000, this._budget * 1.1);
    // cycles/sec tracking (wall-clock average)
    this._cpsWindow.push({ t: t0, ran });
    if (this._cpsWindow.length > 40) this._cpsWindow.shift();
    const span = (this._cpsWindow[this._cpsWindow.length - 1].t - this._cpsWindow[0].t) / 1000;
    if (span > 0.2) {
      const sum = this._cpsWindow.reduce((a, e) => a + e.ran, 0);
      this.cyclesPerSecond = sum / span;
    }
    return ran;
  }

  /** Simulated seconds since firmware load. */
  get simTime() { return this.cpu ? this.cpu.cycles / F_CPU : 0; }

  /**
   * Drive an AVR input pin from the circuit (only meaningful when the pin
   * is configured as input). Values are cached to avoid redundant writes.
   */
  setPinLevel(pinId, high) {
    const meta = ARDUINO_PINS[pinId];
    if (!meta || !this.cpu) return;
    if (this._inputCache.get(pinId) === high) return;
    this._inputCache.set(pinId, high);
    const port = meta.port === 'B' ? this.portB : meta.port === 'C' ? this.portC : this.portD;
    port.setPin(meta.bit, high);
  }

  /**
   * Per-pin report: { output, level, pullup, duty, freq }.
   * duty/freq are measured from recorded edges over the last ~0.3 s of
   * simulated time; for slow signals duty collapses to the DC level.
   */
  pinReport() {
    const out = new Map();
    if (!this.cpu) return out;
    const nowC = this.cpu.cycles;
    for (const [pinId, meta] of Object.entries(ARDUINO_PINS)) {
      const ddr = this.cpu.data[DDR_DATA_ADDR[meta.port]];
      const port = this.cpu.data[PORT_DATA_ADDR[meta.port]];
      const output = !!((ddr >> meta.bit) & 1);
      const level = (port >> meta.bit) & 1;
      const pullup = !output && !!level; // input + PORT bit set = pull-up on
      let duty = level, freq = 0;
      const arr = this.edges.get(pinId);
      if (output && arr && arr.length >= 2) {
        const t1 = nowC, t0 = nowC - STAT_WINDOW;
        let high = 0, rising = 0;
        let state = this.pinLevel.get(pinId) ?? level;
        let lastC = t1;
        // walk edges newest -> oldest accumulating high time
        for (let i = arr.length - 1; i >= 0; i--) {
          const e = arr[i];
          if (e.c < t0) break;
          if (state) high += lastC - e.c;
          if (e.l === 1) rising++;
          state = 1 - e.l; // before this edge the pin was at the opposite level
          lastC = e.c;
        }
        if (state) high += lastC - t0;
        const span = Math.min(STAT_WINDOW, nowC) / F_CPU;
        if (span > 0.01) {
          duty = Math.min(1, Math.max(0, high / Math.min(STAT_WINDOW, nowC)));
          freq = rising / span;
        }
      }
      out.set(pinId, { output, level, pullup, duty, freq });
    }
    return out;
  }

  /** Inject a byte into the USART RX path (serial monitor input). */
  sendSerial(byte) {
    if (this.usart) this.usart.writeByte(byte, true);
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
