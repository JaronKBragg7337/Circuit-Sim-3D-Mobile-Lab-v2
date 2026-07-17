/**
 * ADCPeripheral — framework-free ADC (analog-to-digital converter) peripheral
 * for the avr8js ATmega328P simulator.
 *
 * avr8js does not model the ADC, so the browser circuit simulator uses this
 * class to bridge analog voltages into the AVR data bus.
 *
 * Register map (ATmega328P *data space* addresses):
 *   ADCL   0x78  (ADC result low byte)
 *   ADCH   0x79  (ADC result high byte)
 *   ADCSRA 0x7A  (control & status: ADEN|ADSC|ADATE|ADIF|ADIE|ADPS2..0)
 *   ADMUX  0x7C  (REFS1..0|ADLAR|MUX3..0)
 *
 * Behavior:
 *   - Installs a CPU write hook on ADCSRA.
 *   - When firmware sets the ADSC bit (start conversion), the conversion
 *     completes after 13 * 128 = 1664 CPU cycles (13 ADC clock cycles at
 *     prescaler 128, matching a real ATmega328P @ 16 MHz).
 *   - On completion the 10-bit result = round(getVoltage(channel) / 5 * 1023)
 *     is written to ADCL/ADCH (honoring the ADLAR left-adjust bit in ADMUX),
 *     ADIF is set and ADSC is cleared, exactly like real hardware.
 *
 * Usage:
 *   import { CPU } from 'avr8js';
 *   import { ADCPeripheral } from './adc-peripheral.mjs';
 *   const cpu = new CPU(progMem);
 *   const adc = new ADCPeripheral(cpu, (channel) => channel === 0 ? potVolts : 0);
 */

// ATmega328P ADC data-space register addresses
export const ADC_REG = {
  ADCL: 0x78,
  ADCH: 0x79,
  ADCSRA: 0x7a,
  ADCSRB: 0x7b,
  ADMUX: 0x7c,
};

// ADCSRA bits
export const ADEN = 0x80; // ADC enable
export const ADSC = 0x40; // ADC start conversion
export const ADATE = 0x20; // ADC auto trigger enable
export const ADIF = 0x10; // ADC interrupt flag

// ADMUX bits
export const ADLAR = 0x20; // left-adjust result

/** A normal conversion takes 13 ADC clock cycles; with prescaler 128 that is 13*128 CPU cycles. */
export const ADC_CONVERSION_CYCLES = 13 * 128; // 1664

export class ADCPeripheral {
  /**
   * @param {import('avr8js').CPU} cpu avr8js CPU instance
   * @param {(channel: number) => number} getVoltage returns the analog voltage
   *        (0..5 V) currently present on the given ADC channel (0..7)
   */
  constructor(cpu, getVoltage) {
    this.cpu = cpu;
    this.getVoltage = getVoltage;
    this.conversions = 0;

    cpu.writeHooks[ADC_REG.ADCSRA] = (value, oldValue) => {
      // A fresh conversion starts when ADSC is written high while no
      // conversion is already in progress.
      if (value & ADSC && !(oldValue & ADSC)) {
        cpu.addClockEvent(() => this._completeConversion(), ADC_CONVERSION_CYCLES);
      }
      // Return a falsy value so avr8js still stores the written value in
      // cpu.data[ADCSRA] (firmware polls the ADSC bit there).
      return false;
    };
  }

  _completeConversion() {
    const { cpu } = this;
    const admux = cpu.data[ADC_REG.ADMUX];
    const channel = admux & 0x0f;
    const volts = Number(this.getVoltage(channel)) || 0;
    let result = Math.round((volts / 5) * 1023);
    result = result < 0 ? 0 : result > 1023 ? 1023 : result;

    if (admux & ADLAR) {
      // Left adjusted: ADCH holds the top 8 bits, ADCL the bottom 2.
      const adjusted = result << 6;
      cpu.data[ADC_REG.ADCL] = adjusted & 0xff;
      cpu.data[ADC_REG.ADCH] = (adjusted >> 8) & 0xff;
    } else {
      cpu.data[ADC_REG.ADCL] = result & 0xff;
      cpu.data[ADC_REG.ADCH] = (result >> 8) & 0x03;
    }

    // Set ADIF, clear ADSC — conversion complete.
    cpu.data[ADC_REG.ADCSRA] = (cpu.data[ADC_REG.ADCSRA] | ADIF) & ~ADSC;
    this.conversions++;
  }
}
