const test = require('node:test');
const assert = require('node:assert');
const F = require('../finishes.js');

// simple text items: each word laid out left to right on a line at (x, y), 6 pt per character
function line(y, x, words, h = 8) {
  const out = [];
  for (const w of words) { out.push({ str: w, x, y, ux: 1, uy: 0, w: w.length * 6, h }); x += w.length * 6 + (w === '|' ? 60 : 6); }
  return out.filter(i => i.str !== '|');
}
const legend = { page: 5, items: [
  ...line(100, 50, ['ROOM', 'FINISH', 'SCHEDULE'], 14),
  ...line(130, 50, ['PT-1', '|', 'SHERWIN', 'WILLIAMS', '|', 'SW', '7029', 'AGREEABLE', 'GRAY', '|', 'EGGSHELL']),
  ...line(145, 50, ['PT-2', '|', 'SW', '6258', 'TRICORN', 'BLACK', 'ACCENT', 'WALL']),
  ...line(160, 50, ['WC-1', '|', 'TYPE', 'II', 'VINYL', 'WALL', 'COVERING']),
  ...line(175, 50, ['ACT-1', '|', "2'x4'", 'ACOUSTIC', 'CEILING', 'TILE']),
  ...line(190, 50, ['EP-1', '|', 'EPOXY', 'FLOOR', 'COATING'])
] };
const plan = { page: 2, items: [
  ...line(300, 400, ['OFFICE', '201']), ...line(312, 400, ['PT', '-', '2']), ...line(500, 100, ['PT-1']), ...line(520, 100, ['PT1']),
  ...line(600, 100, ['WALL', 'TYPE', '3']), ...line(620, 100, ['GWB', 'CEILING']), ...line(640, 100, ['A-201'], 30)
] };
const scanned = { page: 3, items: [] };

test('scan finds codes, descriptions and the schedule page', () => {
  const r = F.scan([plan, scanned, legend]);
  const cat = k => r.cats.find(c => c.key === k).found;
  const pt1 = cat('paint').find(f => f.id === 'PT-1');
  assert.strictEqual(pt1.count, 3);
  assert.deepStrictEqual(pt1.pages, [2, 5]);
  assert.match(pt1.desc, /SHERWIN WILLIAMS · SW 7029 AGREEABLE GRAY · EGGSHELL/);
  const pt2 = cat('paint').find(f => f.id === 'PT-2');
  assert.strictEqual(pt2.count, 2); // "PT - 2" split across text pieces still counts
  assert.match(pt2.desc, /TRICORN BLACK/);
  assert.ok(cat('paint').some(f => f.kind === 'word' && /Accent/.test(f.label)));
  assert.match(cat('wallcovering').find(f => f.id === 'WC-1').desc, /VINYL WALL COVERING/);
  assert.ok(cat('wallcovering').some(f => f.label === 'Wall covering'));
  assert.ok(cat('walltype').some(f => f.id === 'WT-3'));
  assert.ok(cat('ceiling').some(f => f.id === 'ACT-1'));
  assert.ok(cat('ceiling').some(f => f.label === 'Drywall ceiling'));
  assert.ok(cat('special').some(f => f.id === 'EP-1'));
  assert.deepStrictEqual(r.schedules, [5]);
  assert.deepStrictEqual(r.blankPages, [3]);
  assert.strictEqual(r.textPages, 2);
});

test('search: forgiving codes, phrases and highlight boxes', () => {
  const hits = F.search([plan, legend], 'pt-2');
  assert.strictEqual(hits.length, 2);
  assert.strictEqual(hits[0].page, 2);
  assert.strictEqual(hits[0].boxes.length, 3); // "PT" "-" "2"
  assert.strictEqual(F.search([plan, legend], 'PT2').length, 2);
  assert.strictEqual(F.search([plan, legend], 'PT-12').length, 0);
  assert.strictEqual(F.search([legend], 'vinyl wall covering').length, 1);
  // the box sits over the letters: from x to x + width, above the baseline
  const [b] = F.search([plan], 'PT-1')[0].boxes;
  assert.ok(b[0][0] === 100 && b[1][0] === 124 && b[2][1] < 500 && b[0][1] > 500);
  // part of a word: only that part is boxed
  const part = F.search([plan], 'FICE')[0].boxes[0];
  assert.strictEqual(part[0][0], 400 + 12);
  assert.strictEqual(F.sheetPage([legend, plan], 'A-201'), 2);
  assert.strictEqual(F.sheetPage([legend], 'A-999'), 0);
});

test('rotated sheets get rotated boxes', () => {
  const pg = { page: 1, items: [{ str: 'PT-4', x: 100, y: 400, ux: 0, uy: -1, w: 24, h: 8 }] };
  const b = F.search([pg], 'PT-4')[0].boxes[0];
  assert.ok(Math.abs(b[1][1] - (400 - 24 + 0)) < 3, JSON.stringify(b)); // runs up the page
});

test('found finishes become sensible paint systems', () => {
  assert.strictEqual(F.presetFor('paint', { kind: 'code', label: 'PT-1', desc: 'SW 7029 EGGSHELL' }), 'custom_wall');
  assert.strictEqual(F.presetFor('ceiling', { kind: 'code', label: 'CLG-1', desc: 'GYP BD PAINTED' }), 'ceilings_flat');
  assert.strictEqual(F.presetFor('ceiling', { kind: 'code', label: 'ACT-1', desc: '' }), 'custom_area');
  assert.strictEqual(F.presetFor('special', { kind: 'code', label: 'EP-1', desc: 'EPOXY FLOOR' }), 'epoxy');
  assert.strictEqual(F.systemName({ kind: 'code', label: 'PT-2', desc: 'SW 6258 TRICORN BLACK' }), 'PT-2 — SW 6258 TRICORN BLACK');
  assert.strictEqual(F.systemName({ kind: 'word', label: 'Wall covering' }), 'Wall covering');
});
