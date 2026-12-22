'use strict';

const { parseCode, parseCensusCode, parseCoordinate } = require('../../src/geo-import/identifiers');
const { parseCsv, CsvError } = require('../../src/geo-import/csv');
const { searchKey, stripReservationSuffix, teluguProblem } = require('../../src/geo-import/text');

describe('identifiers: malformed values are errors, never converted (U7, U8)', () => {
  test.each([
    ['4.0102E7', 'scientific notation'],
    ['4.0102e+07', 'scientific notation, lower case'],
    ['501.0', 'decimal point'],
    ['-5', 'sign'],
    ['+5', 'sign'],
    ['5a', 'letter'],
    ['0501', 'leading zero on an LGD code'],
    ['5 01', 'inner space'],
    ['١٢٣', 'non-ASCII digits'],
  ])('parseCode rejects %j (%s)', (raw) => {
    const r = parseCode(raw);
    expect(r.value).toBeNull();
    expect(r.error).toMatch(/not a plain positive integer/);
  });

  test('parseCode keeps the exact digits as a string, trimmed', () => {
    expect(parseCode(' 576262 ')).toEqual({ value: '576262', error: null });
    expect(typeof parseCode('9007199254740993', { max: '99999999999999999999' }).value).toBe('string');
    expect(parseCode('9007199254740993', { max: '99999999999999999999' }).value).toBe('9007199254740993');
  });

  test('blank and LGD 0 become NULL, never an empty string', () => {
    expect(parseCode('', { required: false })).toEqual({ value: null, error: null });
    expect(parseCode('   ', { required: false })).toEqual({ value: null, error: null });
    expect(parseCode('0', { zeroIsNull: true, required: false })).toEqual({ value: null, error: null });
    expect(parseCode('', { label: 'x' }).error).toBe('x is missing');
    expect(parseCode('0').error).toMatch(/not a plain positive integer/);
  });

  test('range limits are checked on the digit string', () => {
    expect(parseCode('65535', { max: '65535' }).value).toBe('65535');
    expect(parseCode('65536', { max: '65535' }).error).toMatch(/exceeds/);
    expect(parseCode('4294967296').error).toMatch(/exceeds/);
  });

  test('census codes: digits only, width enforced, leading zeros kept, 0 -> NULL', () => {
    expect(parseCensusCode('04305', { width: 5 })).toEqual({ value: '04305', error: null });
    expect(parseCensusCode('4305', { width: 5 }).error).toMatch(/not 5 digits/);
    expect(parseCensusCode('40102000')).toEqual({ value: '40102000', error: null });
    expect(parseCensusCode('0')).toEqual({ value: null, error: null });
    expect(parseCensusCode('')).toEqual({ value: null, error: null });
    expect(parseCensusCode('4.0102E7').error).toMatch(/not digits only/);
    expect(parseCensusCode('6100.0').error).toMatch(/not digits only/);
  });
});

describe('coordinates: exact text, bounds (V7), no float rounding', () => {
  const lat = (raw) => parseCoordinate(raw, { min: 15.5, max: 20.5, label: 'latitude' });
  test('keeps all 13 decimals exactly as written', () => {
    expect(lat('18.4648757571776')).toEqual({ value: '18.4648757571776', error: null, kind: null });
  });
  test('bounds are inclusive and compared exactly', () => {
    expect(lat('15.5').value).toBe('15.5');
    expect(lat('20.5000000000000').value).toBe('20.5000000000000');
    expect(lat('20.5000000000001').kind).toBe('OUT_OF_BOUNDS');
    expect(lat('15.4999999999999').kind).toBe('OUT_OF_BOUNDS');
    expect(lat('0').kind).toBe('OUT_OF_BOUNDS');
  });
  test.each(['', 'abc', '18,46', '1e1', '18.12345678901234', '1234.5', 'NaN'])('rejects %j as not numeric', (raw) => {
    expect(lat(raw).kind).toBe('NOT_NUMERIC');
    expect(lat(raw).value).toBeNull();
  });
});

describe('CSV reader', () => {
  test('quoted fields, embedded commas, quotes and newlines; BOM; text kept exact', () => {
    const { header, rows } = parseCsv('\uFEFFa,b\n"1,2","say ""hi""\nline2"\n007,4.0102E7\n', 't');
    expect(header).toEqual(['a', 'b']);
    expect(rows[0].record).toEqual({ a: '1,2', b: 'say "hi"\nline2' });
    expect(rows[1].record).toEqual({ a: '007', b: '4.0102E7' });
    expect(rows[1].line).toBe(4);
  });
  test.each([
    ['a,b\n1\n', /1 fields, header has 2/],
    ['a,b\n"1,2\n', /unterminated/],
    ['a,b\n1"x",2\n', /quote inside an unquoted field/],
    ['a,a\n1,2\n', /duplicate column names/],
    ['a\n\uFFFD\n', /U\+FFFD/],
  ])('rejects malformed input %#', (text, re) => {
    expect(() => parseCsv(text, 't')).toThrow(CsvError);
    expect(() => parseCsv(text, 't')).toThrow(re);
  });
});

describe('text rules', () => {
  test('search key is upper-case letters only', () => {
    expect(searchKey('Kumuram Bheem-Asifabad (ST)')).toBe('KUMURAMBHEEMASIFABADST');
  });
  test('reservation suffix is stripped only when it matches', () => {
    expect(stripReservationSuffix('Adilabad (ST)', 'ST')).toBe('Adilabad');
    expect(stripReservationSuffix('Adilabad (ST)', 'SC')).toBe('Adilabad (ST)');
    expect(stripReservationSuffix('Chennur(SC)', 'SC')).toBe('Chennur');
  });
  test('Telugu check separates damaged bytes from Latin text', () => {
    expect(teluguProblem('అంకాపూర్')).toBeNull();
    expect(teluguProblem('à°…')).toMatch(/mis-decoded/);
    expect(teluguProblem('a\uFFFDb')).toMatch(/U\+FFFD/);
    expect(teluguProblem('Adilabad')).toMatch(/no Telugu letters/);
  });
});
