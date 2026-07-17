/**
 * presets.js — ready-made circuits. Each preset auto-places parts (breadboard
 * hole anchors + rotation + props) and wires, then loads the matching
 * firmware key from firmware.js. Coordinates are verified against the
 * breadboard topology: rows a-e share one strip per column (top bank),
 * rows f-j another (bottom bank); rails run the full board length.
 *
 * Part:  { type, id, at: "e20" | [x,z], rot: 0..3, props: {...} }
 * Wire:  { a, b, color }   endpoints: hole ids, rail names, Arduino pins,
 *        or component terminals like "bat1:p".
 */

export const PRESETS = [
  {
    id: 'blink',
    name: 'Blink',
    firmware: 'blink',
    parts: [
      { type: 'led', id: 'led1', at: 'e20', rot: 0, props: { color: 'red' } },
      { type: 'resistor', id: 'r1', at: 'a20', rot: 0, props: { ohms: 330 } },
    ],
    wires: [
      { a: 'D13', b: 'b24', color: 'yellow' },   // D13 -> resistor p2 (strip T24)
      { a: 'g20', b: 'railB-', color: 'black' }, // LED kathode strip -> ground rail
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'D13 toggles ~1 Hz. Current: 5V -> 330 ohm -> LED -> GND.',
  },

  {
    id: 'button_led',
    name: 'Button -> LED',
    firmware: 'button_led',
    parts: [
      { type: 'led', id: 'led1', at: 'e25', rot: 0, props: { color: 'red' } },
      { type: 'resistor', id: 'r1', at: 'a25', rot: 0, props: { ohms: 330 } },
      { type: 'button', id: 'btn1', at: 'e10', rot: 0, props: { pressed: false, latch: false } },
    ],
    wires: [
      { a: 'D13', b: 'b29', color: 'yellow' },   // LED drive
      { a: 'g25', b: 'railB-', color: 'black' },
      { a: 'railB-', b: 'GND', color: 'black' },
      { a: 'D2', b: 'c10', color: 'green' },     // button left side (strip T10)
      { a: 'g10', b: 'railB-', color: 'black' }, // button right side -> GND
    ],
    notes: 'D2 has the internal pull-up on; hold the button to light the LED.',
  },

  {
    id: 'fade',
    name: 'PWM Fade',
    firmware: 'fade',
    parts: [
      { type: 'led', id: 'led1', at: 'e20', rot: 0, props: { color: 'green' } },
      { type: 'resistor', id: 'r1', at: 'a20', rot: 0, props: { ohms: 330 } },
    ],
    wires: [
      { a: 'D9', b: 'b24', color: 'orange' },    // OC1A PWM
      { a: 'g20', b: 'railB-', color: 'black' },
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'Timer1 fast-PWM on D9 ramps duty 0-100%; the solver averages duty to LED brightness.',
  },

  {
    id: 'adc_pwm',
    name: 'Pot -> LED (ADC)',
    firmware: 'adc_pwm',
    parts: [
      { type: 'pot', id: 'pot1', at: 'a15', rot: 0, props: { pos: 0.5, ohms: 10000 } },
      { type: 'led', id: 'led1', at: 'e22', rot: 0, props: { color: 'red' } },
      { type: 'resistor', id: 'r1', at: 'a22', rot: 0, props: { ohms: 330 } },
    ],
    wires: [
      { a: '5V', b: 'b15', color: 'red' },       // pot end a -> 5V
      { a: 'GND', b: 'b17', color: 'black' },    // pot end b -> GND
      { a: 'A0', b: 'b16', color: 'green' },     // wiper -> ADC0
      { a: 'D9', b: 'b26', color: 'orange' },    // PWM out (r1 p2 is on T26)
      { a: 'g22', b: 'railB-', color: 'black' },
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'Turn the pot (drag its knob): A0 voltage sets the D9 PWM duty via the ADC peripheral.',
  },

  {
    id: 'pot_motor',
    name: 'Pot -> Motor',
    firmware: 'adc_pwm',
    parts: [
      { type: 'pot', id: 'pot1', at: 'a15', rot: 0, props: { pos: 0.5, ohms: 10000 } },
      { type: 'motor', id: 'mot1', at: 'e20', rot: 0, props: {} },
    ],
    wires: [
      { a: '5V', b: 'b15', color: 'red' },
      { a: 'GND', b: 'b17', color: 'black' },
      { a: 'A0', b: 'b16', color: 'green' },
      { a: 'D9', b: 'a20', color: 'orange' },    // motor + (strip T20)
      { a: 'b23', b: 'railB-', color: 'black' }, // motor - (strip T23)
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'Pot position -> ADC -> PWM duty -> motor speed (soft whir scales with rpm).',
  },

  {
    id: 'lcd_hello',
    name: 'LCD Hello',
    firmware: 'lcd_hello',
    parts: [
      { type: 'lcd', id: 'lcd1', at: 'a1', rot: 0, props: {} },
    ],
    wires: [
      { a: 'c1', b: 'GND', color: 'black' },     // VSS
      { a: 'c2', b: '5V', color: 'red' },        // VDD
      { a: 'c3', b: 'GND', color: 'black' },     // V0 (max contrast)
      { a: 'c5', b: 'GND', color: 'black' },     // RW = write
      { a: 'c4', b: 'D8', color: 'yellow' },     // RS
      { a: 'c6', b: 'D9', color: 'yellow' },     // EN
      { a: 'c7', b: 'D0', color: 'blue' },       // D0..D7 data bus
      { a: 'c8', b: 'D1', color: 'blue' },
      { a: 'c9', b: 'D2', color: 'blue' },
      { a: 'c10', b: 'D3', color: 'blue' },
      { a: 'c11', b: 'D4', color: 'blue' },
      { a: 'c12', b: 'D5', color: 'blue' },
      { a: 'c13', b: 'D6', color: 'blue' },
      { a: 'c14', b: 'D7', color: 'blue' },
      { a: 'c15', b: '5V', color: 'red' },       // backlight A
      { a: 'c16', b: 'GND', color: 'black' },    // backlight K
    ],
    notes: 'HD44780 in 8-bit mode on PORTD; RS=D8, EN=D9. The glass shows the live decoded text.',
  },

  {
    id: 'tone',
    name: 'Buzzer Tone',
    firmware: 'tone440',
    parts: [
      { type: 'buzzer', id: 'buz1', at: 'c25', rot: 0, props: {} },
    ],
    wires: [
      { a: 'D8', b: 'a25', color: 'orange' },    // signal
      { a: 'a27', b: 'railB-', color: 'black' },
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'D8 outputs a 440 Hz square wave; the buzzer measures the pin frequency and plays it.',
  },

  {
    id: 'serial',
    name: 'Serial Counter',
    firmware: 'serial_hello',
    parts: [],
    wires: [],
    notes: 'No wiring needed: USART TX prints "HELLO n" at 9600 baud. Open the serial monitor.',
  },

  {
    id: 'transistor',
    name: 'Transistor Switch',
    firmware: 'transistor',
    parts: [
      { type: 'npn', id: 'q1', at: 'e5', rot: 0, props: {} },           // e=T5 b=T6 c=T7
      { type: 'resistor', id: 'r1', at: 'a6', rot: 0, props: { ohms: 1000 } },  // base resistor
      { type: 'resistor', id: 'r2', at: 'a20', rot: 0, props: { ohms: 330 } },  // collector load
      { type: 'led', id: 'led1', at: 'e20', rot: 0, props: { color: 'yellow' } },
    ],
    wires: [
      { a: 'D13', b: 'b10', color: 'yellow' },   // D13 -> base resistor (T10)
      { a: '5V', b: 'b24', color: 'red' },       // 5V -> collector resistor (T24)
      { a: 'g20', b: 'd7', color: 'orange' },    // LED kathode -> collector (T7)
      { a: 'd5', b: 'railB-', color: 'black' },  // emitter -> GND rail
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'D13 drives the 2N2222 base through 1k; the short-short-long pattern switches the LED.',
  },

  {
    id: 'rgb_lab',
    name: 'RGB Color Lab',
    firmware: 'fade',
    parts: [
      { type: 'resistor', id: 'rr', at: 'a16', rot: 0, props: { ohms: 330 } },
      { type: 'resistor', id: 'rg', at: 'c17', rot: 0, props: { ohms: 330 } },
      { type: 'resistor', id: 'rb', at: 'b18', rot: 0, props: { ohms: 330 } },
      { type: 'rgbled', id: 'rgb1', at: 'e20', rot: 0, props: {} },
    ],
    wires: [
      { a: '5V', b: 'a16', color: 'red' },
      { a: '3V3', b: 'c17', color: 'green' },
      { a: 'D9', b: 'b18', color: 'blue' },
      { a: 'e23', b: 'railB-', color: 'black' },
      { a: 'railB-', b: 'GND', color: 'black' },
    ],
    notes: 'The red and green dies stay lit while Timer1 fades the blue die on D9, mixing the colors inside one physical LED.',
  },

  {
    id: 'diode_guard',
    name: 'Diode Protected LED',
    firmware: null,
    parts: [
      { type: 'battery', id: 'bat1', at: [-6.4, 4.0], rot: 0, props: { volts: 9 } },
      { type: 'diode', id: 'd1', at: 'a8', rot: 0, props: { model: '1N4148' } },
      { type: 'resistor', id: 'r1', at: 'a11', rot: 0, props: { ohms: 330 } },
      { type: 'led', id: 'led1', at: 'e15', rot: 0, props: { color: 'yellow' } },
    ],
    wires: [
      { a: 'bat1:p', b: 'a8', color: 'red' },
      { a: 'f15', b: 'bat1:n', color: 'black' },
    ],
    notes: 'The glass diode adds a one-way 0.7 V junction before the resistor and LED. Rotate it to see the circuit stop conducting.',
  },

  {
    id: 'capacitor_fade',
    name: 'Capacitor Fade',
    firmware: null,
    parts: [
      { type: 'battery', id: 'bat1', at: [-6.4, 4.0], rot: 0, props: { volts: 9 } },
      { type: 'led', id: 'led1', at: 'e10', rot: 3, props: { color: 'blue' } },
      { type: 'resistor', id: 'r1', at: 'a11', rot: 0, props: { ohms: 1000 } },
      { type: 'capacitor', id: 'c1', at: 'e15', rot: 0, props: { microfarads: 470, polarized: true } },
    ],
    wires: [
      { a: 'bat1:p', b: 'e10', color: 'red' },
      { a: 'e16', b: 'bat1:n', color: 'black' },
    ],
    notes: 'The 470 µF capacitor begins empty. Current lights the blue LED, then fades as charge accumulates. Press Reset to discharge and repeat.',
  },

  {
    id: 'flashlight',
    name: 'Battery Flashlight',
    firmware: null, // no MCU involved: pure DC circuit
    parts: [
      { type: 'battery', id: 'bat1', at: [-6.4, 4.0], rot: 0, props: { volts: 9 } },
      { type: 'switch', id: 'sw1', at: 'e10', rot: 0, props: { closed: true } },
      { type: 'resistor', id: 'r1', at: 'a12', rot: 0, props: { ohms: 330 } },
      { type: 'led', id: 'led1', at: 'e16', rot: 0, props: { color: 'blue' } },
    ],
    wires: [
      { a: 'bat1:p', b: 'd10', color: 'red' },   // battery + -> switch p1 (T10)
      { a: 'g16', b: 'bat1:n', color: 'black' }, // LED kathode (B16) -> battery -
    ],
    notes: '9V -> switch -> 330 ohm -> LED -> back to battery. Flip the slide switch.',
  },
];
