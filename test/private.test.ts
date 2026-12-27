// The check before anything becomes public. All of this is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hiddenIn, search, type Secrets } from '../scripts/check-private.ts';

const secrets = (more: Partial<Secrets> = {}): Secrets => ({
  terms: new Map([['zetamin forte', 'supplement or medicine']]), exact: new Map([['55512345', 'product number of a real food']]),
  texts: [['a note', 'Bring the blue pot back to the neighbours before Friday evening']], pairs: [['weights of a real batch', /\b123 ?g\b.{0,60}?\b456 ?g\b/gi]],
  words: [/uncle bob/i], allowed: new Set(), pictures: new Set(), ...more,
});
const found = (text: string, more?: Partial<Secrets>) => search([{ where: 'x', text }], secrets(more)).map((f) => f.found);

test('names, numbers and weights of the real data are found, however they are written', () => {
  assert.deepEqual(found("name: 'ZETAMIN-Forte'"), ['zetamin forte']);
  assert.deepEqual(found('migros_id: "55512345"'), ['55512345']);
  assert.deepEqual(found('Beans: 123 g dry gave 456 g.'), ['123 g dry gave 456 g']);
  assert.deepEqual(found('Ask Uncle Bob'), ['uncle bob']);
  assert.deepEqual(found('Boil the beans for 20 minutes, 100 g for each.'), []);
});

test('a passage of a private text is found as a whole, and allowing its start does not allow more', () => {
  const start = 'bring the blue pot back to';
  assert.deepEqual(found('// Bring the blue pot, back to me'), [start]);
  assert.deepEqual(found('// Bring the blue pot, back to me', { allowed: new Set([start]) }), []);
  assert.deepEqual(found('Bring the blue pot back to the neighbours.', { allowed: new Set([start]) }), [`${start} the neighbours`]);
  assert.deepEqual(found('Bring the blue pot.'), []);
});

test('keys, addresses and paths are found without knowing them', () => {
  // Put together here, so that this file is not a finding itself.
  const all = [['sk', 'ant', 'a1b2'.repeat(5)].join('-'), `-----BEGIN ${'PRIVATE KEY'}`, ['somebody', 'mail.test'].join('@'), ['', 'Users', 'somebody'].join('/'), ['192', '168', '1', '20'].join('.'), ['+41', '79', '555', '01', '23'].join(' ')];
  for (const secret of all) assert.deepEqual(found(`x = ${secret}`), [secret]);
});

test('a picture that carries a comment or a place is named', () => {
  const chunk = (kind: string, data = '') => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(kind + data, 4, 'latin1'); return b; };
  const png = (...chunks: Buffer[]) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), ...chunks]);
  assert.deepEqual(hiddenIn(png(chunk('IHDR'), chunk('IEND'))), []);
  assert.deepEqual(hiddenIn(png(chunk('IHDR'), chunk('tEXt', 'Author'), chunk('eXIf', 'GPS'), chunk('IEND'))), ['tEXt', 'eXIf']);
});
