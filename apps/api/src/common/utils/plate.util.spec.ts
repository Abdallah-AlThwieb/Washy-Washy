import { normalisePlate, plateRegion } from './plate.util';

/**
 * The plate is how a cleaner identifies the car in a basement with 400 others.
 * Getting the region/serial split wrong sends them to the wrong vehicle, so
 * these are worth more than they look.
 */
describe('normalisePlate', () => {
  it('honours the separator the customer typed', () => {
    // "1234567" is genuinely ambiguous. If the customer typed the dash, that
    // is the answer — do not re-derive it.
    expect(normalisePlate('12-34567')).toBe('12-34567');
    expect(normalisePlate('1-234567')).toBe('1-234567');
    expect(normalisePlate('12 34567')).toBe('12-34567');
    expect(normalisePlate('12/34567')).toBe('12-34567');
    expect(normalisePlate('  12 - 34567  ')).toBe('12-34567');
  });

  it('splits an unseparated run the conventional way', () => {
    expect(normalisePlate('1234567')).toBe('12-34567'); // 7 digits → 2-digit region
    expect(normalisePlate('123456')).toBe('1-23456'); // 6 digits → 1-digit region
    expect(normalisePlate('12345678')).toBe('12-345678');
  });

  it('converts Arabic-Indic digits', () => {
    expect(normalisePlate('١٢-٣٤٥٦٧')).toBe('12-34567');
    expect(normalisePlate('١٢٣٤٥٦٧')).toBe('12-34567');
  });

  it('is idempotent', () => {
    for (const plate of ['12-34567', '1-23456', '12-345678']) {
      expect(normalisePlate(normalisePlate(plate))).toBe(plate);
    }
  });

  it('rejects anything that cannot be a plate', () => {
    expect(() => normalisePlate('123')).toThrow();
    expect(() => normalisePlate('123456789')).toThrow();
    expect(() => normalisePlate('ABC')).toThrow();
    expect(() => normalisePlate('')).toThrow();
  });

  it('reports the region', () => {
    expect(plateRegion(normalisePlate('12-34567'))).toBe('12');
    expect(plateRegion(normalisePlate('1-234567'))).toBe('1');
  });
});
