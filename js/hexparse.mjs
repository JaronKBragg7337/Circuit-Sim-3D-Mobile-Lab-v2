/**
 * hexparse.mjs — minimal Intel HEX parser (DOM-free, dependency-free).
 * Shared by js/avr.js (browser runner) and the Node logic tests.
 *
 * Supports record types 00 (data), 01 (EOF), 04 (extended linear address).
 * Every record's checksum is verified; throws on any malformed line.
 */

/**
 * Parse Intel HEX text into a byte array.
 * @param {string} text
 * @param {number} [size] flash size in bytes (default 32 KiB, ATmega328P)
 * @returns {Uint8Array}
 */
export function parseIntelHex(text, size = 0x8000) {
  const bytes = new Uint8Array(size).fill(0xff);
  let upper = 0;
  let sawEOF = false;
  let maxAddr = 0;
  const lines = text.split(/\r?\n/);
  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln].trim();
    if (!line) continue;
    if (line[0] !== ':') throw new Error(`hex line ${ln + 1}: missing ':'`);
    const rec = [];
    for (let i = 1; i < line.length; i += 2) {
      const b = parseInt(line.substr(i, 2), 16);
      if (Number.isNaN(b)) throw new Error(`hex line ${ln + 1}: bad byte '${line.substr(i, 2)}'`);
      rec.push(b);
    }
    if (rec.length < 5) throw new Error(`hex line ${ln + 1}: record too short`);
    const [len, addrHi, addrLo, type] = rec;
    const data = rec.slice(4, 4 + len);
    if (data.length !== len) throw new Error(`hex line ${ln + 1}: length mismatch`);
    let sum = len + addrHi + addrLo + type;
    for (const b of data) sum += b;
    const checksum = rec[4 + len];
    if (((sum + checksum) & 0xff) !== 0)
      throw new Error(`hex line ${ln + 1}: bad checksum (got 0x${checksum.toString(16)})`);
    const addr = upper + ((addrHi << 8) | addrLo);
    if (type === 0x00) {
      if (addr + len > size) throw new Error(`hex line ${ln + 1}: data exceeds flash size`);
      for (let i = 0; i < len; i++) bytes[addr + i] = data[i];
      maxAddr = Math.max(maxAddr, addr + len);
    } else if (type === 0x01) {
      sawEOF = true;
      break;
    } else if (type === 0x04) {
      upper = ((data[0] << 8) | data[1]) << 16;
    }
    // other record types ignored
  }
  if (!sawEOF) throw new Error('hex: missing EOF record');
  return bytes.slice(0, Math.max(maxAddr, 2));
}

/**
 * Parse Intel HEX text into the Uint16Array program memory avr8js expects
 * (little-endian word packing, like avr8js's own loadHex).
 * @param {string} text
 * @returns {Uint16Array}
 */
export function intelHexToUint16Array(text) {
  const bytes = parseIntelHex(text);
  const words = new Uint16Array(Math.ceil(bytes.length / 2));
  for (let i = 0; i < words.length; i++)
    words[i] = (bytes[i * 2] ?? 0xff) | ((bytes[i * 2 + 1] ?? 0xff) << 8);
  return words;
}
