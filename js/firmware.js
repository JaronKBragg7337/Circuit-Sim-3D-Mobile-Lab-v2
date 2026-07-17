/**
 * firmware.js — verified ATmega328P firmware images for the browser circuit
 * simulator. Each hex string was assembled by the project's own AVR assembler
 * (asm.mjs) and verified by executing it on avr8js (see asmtest.mjs/REPORT.md).
 *
 * Load with: const cpu = new CPU(intelHexToUint16Array(FIRMWARE.blink.hex));
 */
export const FIRMWARE = {
  blink: {
    name: "Blink (D13)",
    source: "// Arduino-style reference; firmware is hand-assembled AVR (see hex)\n// Register mapping: D13 = PB5. PINB write toggles PORTB.\nvoid setup() {\n  pinMode(13, OUTPUT);        // sbi DDRB, 5\n}\nvoid loop() {\n  digitalWrite(13, !digitalRead(13));  // sbi PINB, 5\n  delay(500);                 // ~0.5 s software delay loop (30 * 65536 * 4 cycles)\n}",
    hex: ":100000000FEF0DBF08E00EBF259A1D9A01D0FDCF5E\n:100010004EE18FEF9FEF0197F1F74A95D1F70895E1\n:00000001FF",
  },
  button_led: {
    name: "Button LED (D2 -> D13)",
    source: "// Arduino-style reference; D2 = PD2 (button to GND), D13 = PB5 (LED)\nvoid setup() {\n  pinMode(2, INPUT_PULLUP);   // cbi DDRD,2 + sbi PORTD,2\n  pinMode(13, OUTPUT);        // sbi DDRB, 5\n}\nvoid loop() {\n  if (digitalRead(2) == LOW)  // sbis PIND, 2\n    digitalWrite(13, HIGH);   // pressed  -> sbi PORTB, 5\n  else\n    digitalWrite(13, LOW);    // released -> cbi PORTB, 5\n}",
    hex: ":100000000FEF0DBF08E00EBF259A52985A9A4A9BEF\n:0A00100002C02D98FCCF2D9AFACF04\n:00000001FF",
  },
  fade: {
    name: "PWM Fade (D9, Timer1)",
    source: "// Arduino-style reference; D9 = PB1 = OC1A (Timer1 hardware PWM)\nvoid setup() {\n  pinMode(9, OUTPUT);\n  // Timer1: Fast PWM 8-bit, clk/64, OC1A non-inverting\n  TCCR1A = 0x81;  // COM1A1 | WGM10\n  TCCR1B = 0x0B;  // WGM12 | CS11 | CS10\n}\nint duty = 0, dir = 1;\nvoid loop() {\n  OCR1A = duty;               // sts OCR1AL\n  delayMicroseconds(260);     // ~4.1k cycle step delay\n  duty += dir;\n  if (duty == 255) dir = -1;\n  if (duty == 0)   dir = +1;\n}",
    hex: ":100000000FEF0DBF08E00EBF219A01E800938000BA\n:100010000BE000938100222720938900002711E044\n:100020000093880008D0010F0F3F09F41FEF003044\n:10003000B9F711E0F5CF8FEF93E00197F1F708954D\n:00000001FF",
  },
  adc_pwm: {
    name: "ADC -> PWM (A0 -> D9)",
    source: "// Arduino-style reference; A0 = ADC0, D9 = PB1 = OC1A\nvoid setup() {\n  pinMode(9, OUTPUT);\n  TCCR1A = 0x81;              // Fast PWM 8-bit non-inverting\n  TCCR1B = 0x0B;              // clk/64\n  ADMUX  = 0x60;              // AVcc reference, ADLAR=1, channel 0\n}\nvoid loop() {\n  ADCSRA = 0xC7;              // ADEN | ADSC | prescaler 128\n  while (ADCSRA & (1 << 6)) {}  // wait for ADSC to clear\n  OCR1A = ADCH;               // 8 MSBs of the 10-bit result\n}",
    hex: ":100000000FEF0DBF08E00EBF219A01E800938000BA\n:100010000BE00093810000E600937C0007EC009366\n:100020007A0010917A0016FDFCCF20917900209380\n:040030008800F4CF81\n:00000001FF",
  },
  serial_hello: {
    name: "Serial Hello (9600 baud)",
    source: "// Arduino-style reference; UART TX = PD1, 9600 8N1\nvoid setup() {\n  UBRR0H = 0; UBRR0L = 103;   // 9600 baud @ 16 MHz\n  UCSR0B = 0x08;              // TXEN\n  UCSR0C = 0x06;              // 8N1\n}\nint counter = 0;\nvoid loop() {\n  Serial.print(\"HELLO \");\n  Serial.print(counter);      // decimal, from flash-resident digits\n  Serial.print(\"\\r\\n\");\n  delay(500);\n  counter++;\n}",
    hex: ":100000000FEF0DBF08E00EBF00270093C50007E605\n:100010000093C40008E00093C10006E00093C20012\n:100020004427EEE9F0E007D00CD0E6EAF0E003D098\n:100030002ED04395F6CF0591003011F01FD0FBCFA5\n:100040000895542F6627543618F054566395FBCF05\n:1000500077275A3018F05A507395FBCF332760300A\n:1000600019F0062F0AD031E0703011F4303011F061\n:10007000072F03D0052F01D00895005D0F93009145\n:10008000C00005FFFCCF0F910093C60008952EE13C\n:100090008FEF9FEF0197F1F72A95D1F70895484523\n:0A00A0004C4C4F2000000D0A000038\n:00000001FF",
  },
  lcd_hello: {
    name: "LCD Hello (HD44780)",
    source: "// Arduino-style reference; LCD data D0..D7 = PD0..PD7, RS = D8 (PB0), EN = D9 (PB1)\n// HD44780 in 8-bit mode, driven with raw register writes.\nvoid setup() {\n  DDRD = 0xFF; DDRB |= 0x03;\n  lcdCommand(0x38); delay(5); // function set x3 (>4.1 ms apart)\n  lcdCommand(0x38); delay(5);\n  lcdCommand(0x38); delay(5);\n  lcdCommand(0x0C);           // display on\n  lcdCommand(0x06);           // entry mode increment\n  lcdCommand(0x01); delay(2); // clear\n  lcdPrint(\"CIRCUIT SIM 3D\");\n  lcdCommand(0xC0);           // DDRAM -> line 2\n  lcdPrint(\"AVR8JS LIVE\");\n}\nvoid loop() {}",
    hex: ":100000000FEF0DBF08E00EBF0FEF0AB9209A219A3B\n:100010002898299808E31DD039D008E31AD036D0A3\n:1000200008E317D033D00CE014D006E012D001E082\n:1000300010D031D0E0EAF0E006D000EC0AD0E0EBDE\n:10004000F0E001D0FFCF0591003011F004D0FBCFDC\n:100050000895289801C0289A0BB9299A0000000039\n:100060000000000000000000000000000000000090\n:10007000000000000000000000000000299801D0EE\n:1000800008958AEF90E00197F1F7089588E092E5EE\n:100090000197F1F7089588E293E20197F1F7089547\n:1000A000434952435549542053494D20334400009D\n:0C00B000415652384A53204C4956450036\n:00000001FF",
  },
  tone440: {
    name: "Tone 440 Hz (D8)",
    source: "// Arduino-style reference; speaker on D8 = PB0\nvoid setup() {\n  pinMode(8, OUTPUT);         // sbi DDRB, 0\n}\nvoid loop() {\n  digitalWrite(8, !digitalRead(8));  // sbi PINB, 0 toggles\n  delayMicroseconds(1136);    // half period of 440 Hz\n}",
    hex: ":100000000FEF0DBF08E00EBF209A189A01D0FDCF68\n:0A00100081EC91E10197F1F70895EA\n:00000001FF",
  },
  transistor: {
    name: "Transistor Pattern (D13)",
    source: "// Arduino-style reference; D13 = PB5 drives an NPN base through a resistor\n// Blink pattern: short - short - long (repeats)\nvoid setup() {\n  pinMode(13, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(13, HIGH); delay(98);   // short pulse\n  digitalWrite(13, LOW);  delay(98);\n  digitalWrite(13, HIGH); delay(98);   // short pulse\n  digitalWrite(13, LOW);  delay(98);\n  digitalWrite(13, HIGH); delay(590);  // long pulse\n  digitalWrite(13, LOW);  delay(393);\n}",
    hex: ":100000000FEF0DBF08E00EBF259A2D9A46E010D0E5\n:100010002D9846E00DD02D9A46E00AD02D9846E066\n:1000200007D02D9A44E204D02D9848E101D0EDCFBD\n:0E0030008FEF9FEF0197F1F74A95D1F70895F2\n:00000001FF",
  },
};
