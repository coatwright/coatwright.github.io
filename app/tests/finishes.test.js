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

// ----- rooms, wall/ceiling types and missing sheets (a made-up office set, laid out like a real architect's sheets) -----
// a room tag: number over name over area (centred), the way plans print them
function tag(x, y, num, name, area, sf) {
  const c = (s, yy, h) => ({ str: s, x: x - s.length * h * 0.3, y: yy, ux: 1, uy: 0, w: s.length * h * 0.6, h });
  const out = [c(num, y, 9.6), c(name, y + 10, 9.6), c(area, y + 16, 6)];
  if (sf) out.push(c(sf, y + 22, 6));
  return out;
}
const floor = { page: 3, items: [
  ...tag(200, 200, '144', 'MEET', '14.6 m²', '157 SF'), ...tag(300, 200, '143', 'MEET', '15.6 m²', '168 SF'),
  ...tag(400, 200, '120', 'STORAGE', '8.1 m²'), ...tag(500, 200, '101', 'OPEN OFFICE', '470.0 m²', '5059 SF'),
  // a two-line name and an imperial-only tag
  { str: '210', x: 600, y: 190, ux: 1, uy: 0, w: 18, h: 9.6 }, { str: 'WAREHOUSE', x: 585, y: 200, ux: 1, uy: 0, w: 52, h: 9.6 },
  { str: 'SUPERVISOR', x: 583, y: 210, ux: 1, uy: 0, w: 56, h: 9.6 }, { str: '277 SF', x: 598, y: 217, ux: 1, uy: 0, w: 22, h: 6 },
  ...line(400, 100, ['P1A', 'P1A', 'P4', 'C-4', 'EW1']),
  ...line(420, 100, ['TYPICAL', 'NOTE:', 'ALL', 'GWB', 'PRIMED', 'AND', 'PAINTED,', 'REFER', 'TO', 'ROOM', 'FINISH', 'SCHEDULE', 'ON', 'A601.']),
  ...line(440, 100, ['FOR', 'RATINGS', 'REFER', 'TO', 'DRAWINGS', 'A112,', 'A113', 'AND', 'A115.', 'SEE', 'A061', 'FOR', 'TYPES.']),
  ...line(700, 700, ['A221'], 30), ...line(650, 700, ['1', ':', '125'])
] };
// the same room on an enlarged plan sheet is not counted twice
const enlarged = { page: 4, items: [...tag(200, 200, '144', 'MEET', '14.6 m²', '157 SF'), ...line(700, 700, ['A401'], 30)] };
const types = { page: 2, items: [
  ...line(100, 50, ['P1A', '-', 'CONCRETE', 'BLOCK', 'WALL', '|', 'FRR', '|', 'STC']),
  ...line(120, 50, ['P4', '-', 'TYPICAL', 'INTERIOR', 'PARTITION', '(124MM)']),
  ...line(140, 50, ['F3', '-', 'ACOUSTIC', 'FURRING', 'WALL', '(80MM)']),
  ...line(160, 50, ['C-4', '-', 'ACOUSTIC', 'DRYWALL', 'CEILING']),
  ...line(180, 50, ['EW1', '-', 'INSULATED', 'METAL', 'PANEL']),
  ...line(200, 50, ['R1', '-', 'TERRACE', 'GREEN', 'ROOF']),
  ...line(220, 50, ['(ACT-1', 'FOR', 'C-3,', 'ACT-2', ')', 'PARTITION']),
  ...line(700, 700, ['A061'], 30)
] };

test('room tags become a room list with areas (metric kept, one per room)', () => {
  const rooms = F.rooms([types, floor, enlarged]);
  assert.strictEqual(rooms.length, 5);
  const meet = rooms.find(r => r.num === '144');
  assert.strictEqual(meet.name, 'MEET');
  assert.strictEqual(meet.shown, '14.6 m²');
  assert.ok(Math.abs(meet.area - 14.6 * 10.7639) < 0.1);
  assert.deepStrictEqual(meet.pages, [3, 4]);
  assert.strictEqual(meet.boxes[0].length, 4);
  const sup = rooms.find(r => r.num === '210');
  assert.strictEqual(sup.name, 'WAREHOUSE SUPERVISOR');
  assert.strictEqual(sup.area, 277);
  assert.strictEqual(rooms.find(r => r.num === '120').name, 'STORAGE');
  const groups = F.roomGroups(rooms);
  assert.strictEqual(groups[0].name, 'OPEN OFFICE');
  const g = groups.find(x => x.name === 'MEET');
  assert.deepStrictEqual(g.rooms.map(r => r.num), ['143', '144']);
});

test('wall and ceiling types come from the legend sheet with their names and tag counts', () => {
  const r = F.scan([types, floor]);
  const wt = r.cats.find(c => c.key === 'walltype').found, cl = r.cats.find(c => c.key === 'ceiling').found;
  const p1a = wt.find(f => f.id === 'P1A');
  assert.strictEqual(p1a.desc, 'Concrete block wall');
  assert.strictEqual(p1a.count, 2);
  assert.deepStrictEqual(p1a.pages, [3]);
  assert.strictEqual(wt.find(f => f.id === 'P4').desc, 'Typical interior partition (124 mm)');
  assert.ok(wt.find(f => f.id === 'F3'));
  assert.strictEqual(cl.find(f => f.id === 'C-4').desc, 'Acoustic drywall ceiling');
  assert.ok(!wt.concat(cl).some(f => f.id === 'R1'), 'roofs are not paint');
  // exterior cladding is listed after the interior types
  const codes = wt.filter(f => f.kind === 'code').map(f => f.id);
  assert.ok(codes.indexOf('EW1') > codes.indexOf('P4'));
  // codes inside another note don't get junk descriptions
  assert.strictEqual(cl.find(f => f.id === 'ACT-2').desc, '');
  assert.strictEqual(F.presetFor('walltype', p1a), 'cmu');
  assert.strictEqual(F.presetFor('walltype', wt.find(f => f.id === 'P4')), 'walls_eggshell');
  assert.strictEqual(F.presetFor('ceiling', cl.find(f => f.id === 'C-4')), 'ceilings_flat');
  assert.strictEqual(r.rooms.length, 5);
});

test('sheets the notes point to but that are not loaded, finish schedule first', () => {
  const miss = F.missingSheets([types, floor, enlarged]);
  assert.strictEqual(miss[0].sheet, 'A601');
  assert.strictEqual(miss[0].why, 'room finish schedule');
  assert.strictEqual(miss[0].important, true);
  assert.deepStrictEqual(miss.map(m => m.sheet).sort(), ['A112', 'A113', 'A115', 'A601']);
  assert.ok(!miss.some(m => m.sheet === 'A061'), 'A061 is loaded');
  assert.deepStrictEqual(F.sheetIds([types, floor]), { 2: 'A061', 3: 'A221' });
});
