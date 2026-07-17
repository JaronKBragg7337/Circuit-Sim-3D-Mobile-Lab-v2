import assert from 'node:assert/strict';
import { Circuit } from '../js/circuit.js';
import { HD44780 } from '../js/hd44780.js';

function close(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: got ${actual}, expected ${expected} ± ${tolerance}`);
}

// Existing resistor + LED behavior remains intact.
{
  const circuit = new Circuit();
  circuit.addComponent('r1', 'resistor', { ohms: 330 });
  circuit.addComponent('led1', 'led', { color: 'red' });
  circuit.addWire('5V', 'r1:p1');
  circuit.addWire('r1:p2', 'led1:anode');
  circuit.addWire('led1:kathode', 'GND');
  circuit.solve(1 / 60);
  close(circuit.components.get('led1').state.current * 1000, 8.95, 0.15, 'red LED current');
}

// Supply shorts are still detected.
{
  const circuit = new Circuit();
  circuit.addWire('5V', 'GND');
  circuit.solve();
  assert.equal(circuit.shorts.length, 1);
}

// The glass diode conducts forward and blocks in reverse.
{
  const circuit = new Circuit();
  circuit.addComponent('d1', 'diode');
  circuit.addComponent('r1', 'resistor', { ohms: 330 });
  circuit.addWire('5V', 'd1:anode');
  circuit.addWire('d1:cathode', 'r1:p1');
  circuit.addWire('r1:p2', 'GND');
  circuit.solve(1 / 60);
  assert.ok(circuit.components.get('d1').state.current > 0.01);

  const reverse = new Circuit();
  reverse.addComponent('d1', 'diode');
  reverse.addComponent('r1', 'resistor', { ohms: 330 });
  reverse.addWire('5V', 'd1:cathode');
  reverse.addWire('d1:anode', 'r1:p1');
  reverse.addWire('r1:p2', 'GND');
  reverse.solve(1 / 60);
  assert.equal(reverse.components.get('d1').state.current, 0);
}

// RGB dies solve independently through their own series resistors.
{
  const circuit = new Circuit();
  circuit.addComponent('rgb1', 'rgbled');
  for (const [channel, supply] of [['r', '5V'], ['g', '3V3'], ['b', '5V']]) {
    const id = `r-${channel}`;
    circuit.addComponent(id, 'resistor', { ohms: 330 });
    circuit.addWire(supply, `${id}:p1`);
    circuit.addWire(`${id}:p2`, `rgb1:${channel}`);
  }
  circuit.addWire('rgb1:k', 'GND');
  circuit.solve(1 / 60);
  const brightness = circuit.components.get('rgb1').state.brightness;
  assert.ok(brightness.r > 0 && brightness.g > 0 && brightness.b > 0);
}

// A 470 µF capacitor charges gradually through 1 kΩ rather than jumping to 5 V.
{
  const circuit = new Circuit();
  circuit.addComponent('c1', 'capacitor', { microfarads: 470, polarized: true });
  circuit.addComponent('r1', 'resistor', { ohms: 1000 });
  circuit.addWire('5V', 'r1:p1');
  circuit.addWire('r1:p2', 'c1:p');
  circuit.addWire('c1:n', 'GND');
  circuit.solve(1 / 60);
  const first = circuit.components.get('c1').state.voltage;
  for (let i = 0; i < 59; i++) circuit.solve(1 / 60);
  const later = circuit.components.get('c1').state.voltage;
  assert.ok(first > 0 && first < 1);
  assert.ok(later > 4 && later < 5);
}

// LCD decoding remains exact.
{
  const lcd = new HD44780();
  lcd.write8(0, 0x38);
  lcd.write8(0, 0x0c);
  lcd.write8(0, 0x01);
  for (const ch of 'CIRCUIT SIM 3D') lcd.write8(1, ch.charCodeAt(0));
  lcd.write8(0, 0xc0);
  for (const ch of 'AVR8JS LIVE') lcd.write8(1, ch.charCodeAt(0));
  assert.deepEqual(lcd.getText(), ['CIRCUIT SIM 3D  ', 'AVR8JS LIVE     ']);
}

console.log('Circuit Sim 3D core tests passed.');
