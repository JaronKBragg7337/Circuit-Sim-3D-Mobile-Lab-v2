/**
 * hd44780.js — DOM-free HD44780 character LCD decoder.
 *
 * Feed it GPIO levels (RS / RW / EN / data bus) either cycle-accurately via
 * setPins() (it latches on the falling edge of EN) or directly via
 * write8(rs, byte). It handles both 8-bit and 4-bit bus modes, the classic
 * 0x30/0x30/0x30/0x20 4-bit init dance, and implements the common commands
 * (clear, home, entry mode, display control, shift, function set, CGRAM /
 * DDRAM addressing). getText() returns the visible 16x2 character window.
 */

export const LCD_COLS = 16;
export const LCD_ROWS = 2;

export class HD44780 {
  constructor(cols = LCD_COLS, rows = LCD_ROWS) {
    this.cols = cols;
    this.rows = rows;
    this.reset();
  }

  reset() {
    this.ddram = new Uint8Array(0x80).fill(0x20); // display data RAM (spaces)
    this.addr = 0;          // DDRAM address counter
    this.addrMode = 'ddram';// 'ddram' | 'cgram'
    this.increment = true;  // entry mode I/D
    this.shiftDisplay = false; // entry mode S
    this.displayOn = false;
    this.cursorOn = false;
    this.blinkOn = false;
    this.displayShift = 0;  // left-shift amount (0..39)
    this.fourBit = false;   // bus mode
    this.nibblePhase = 0;   // 0 = expecting high nibble (4-bit mode)
    this.pendingByte = 0;
    this.initPings = 0;     // consecutive 0x30 function-set latches
    this.lastEn = 0;
    this.powered = true;
    this.dirty = true;      // text changed since last getText()
  }

  /**
   * Cycle/event driven feed. Call whenever any LCD pin changes.
   * Latches the bus on the falling edge of EN (RW must be low = write).
   * @param {{rs:number, en:number, rw?:number, d:number}} p  d = 8-bit bus level
   */
  setPins(p) {
    const en = p.en ? 1 : 0;
    if (this.lastEn === 1 && en === 0 && !p.rw) {
      this._latch(p.rs ? 1 : 0, p.d & 0xff);
    }
    this.lastEn = en;
  }

  /** Direct write (skips EN edge detection). */
  write8(rs, byte) { this._latch(rs ? 1 : 0, byte & 0xff); }

  _latch(rs, b) {
    if (this.fourBit) {
      if (this.nibblePhase === 0) {
        this.pendingByte = (b & 0xf0);
        this.nibblePhase = 1;
        return;
      }
      this.nibblePhase = 0;
      this._byte(rs, this.pendingByte | ((b & 0xf0) >> 4));
      return;
    }
    // 8-bit mode (or init dance): watch for the 4-bit switch sequence
    if (rs === 0) {
      if (b === 0x30) { this.initPings++; this._command(0x38); return; } // 8-bit function set ping
      if (b === 0x20 && this.initPings >= 1) {
        // host switched to 4-bit: next latches arrive as nibble pairs
        this.fourBit = true;
        this.nibblePhase = 0;
        return;
      }
    }
    if (b !== 0x30) this.initPings = 0;
    this._byte(rs, b);
  }

  _byte(rs, b) {
    this.dirty = true;
    if (rs === 0) this._command(b);
    else this._data(b);
  }

  _command(b) {
    if (b & 0x80) {           // set DDRAM address
      this.addr = b & 0x7f;
      this.addrMode = 'ddram';
    } else if (b & 0x40) {    // set CGRAM address
      this.addr = b & 0x3f;
      this.addrMode = 'cgram';
    } else if (b & 0x20) {    // function set
      this.fourBit = !(b & 0x10);
      this.nibblePhase = 0;
    } else if (b & 0x10) {    // cursor / display shift
      if (b & 0x08) {         // shift display
        this.displayShift = (this.displayShift + ((b & 0x04) ? 1 : -1) + 40) % 40;
      } // cursor moves are cosmetic; ignored
    } else if (b & 0x08) {    // display on/off control
      this.displayOn = !!(b & 0x04);
      this.cursorOn = !!(b & 0x02);
      this.blinkOn = !!(b & 0x01);
    } else if (b & 0x04) {    // entry mode set
      this.increment = !!(b & 0x02);
      this.shiftDisplay = !!(b & 0x01);
    } else if (b & 0x02) {    // return home
      this.addr = 0;
      this.addrMode = 'ddram';
      this.displayShift = 0;
    } else {                  // 0x01 clear display
      this.ddram.fill(0x20);
      this.addr = 0;
      this.addrMode = 'ddram';
      this.displayShift = 0;
    }
  }

  _data(b) {
    if (this.addrMode === 'cgram') { this._bumpAddr(0x40); return; } // custom glyphs ignored
    if (this.addr < 0x80) this.ddram[this.addr] = b;
    if (this.shiftDisplay) {
      this.displayShift = (this.displayShift + (this.increment ? 1 : 39)) % 40;
    } else {
      this._bumpAddr(0x80);
    }
  }

  _bumpAddr(wrap) {
    this.addr += this.increment ? 1 : -1;
    if (this.addr < 0) this.addr = wrap - 1;
    if (this.addr >= wrap) this.addr = 0;
  }

  /** Visible text window: [line1, line2], each `cols` characters. */
  getText() {
    this.dirty = false;
    if (!this.powered) return [' '.repeat(this.cols), ' '.repeat(this.cols)];
    const out = [];
    for (let line = 0; line < this.rows; line++) {
      const base = line === 0 ? 0 : 0x40;
      let s = '';
      for (let i = 0; i < this.cols; i++) {
        const a = base + ((i + this.displayShift) % 40);
        s += String.fromCharCode(this.ddram[a] || 0x20);
      }
      out.push(this.displayOn ? s : ' '.repeat(this.cols));
    }
    return out;
  }
}
