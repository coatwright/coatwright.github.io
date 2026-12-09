// Run with: node --test app/tests/takeoff.test.js
const test = require('node:test');
const assert = require('node:assert');
const T = require('../takeoff.js');
const P = require('../pricing.js');

const S = Object.assign({}, P.DEFAULT_SETTINGS, { laborRate: 50, wallPaintPrice: 40, ceilingPaintPrice: 30, trimPaintPrice: 50, suppliesPct: 10, minimumJob: 0, taxRate: 0, depositPct: 0 });
const ft = T.SCALES.find(s => s.label === '1/8" = 1\'-0"').ftPerPt; // 1 point = 1/9 ft

function job(build) {
  const t = T.newTakeoff(S);
  t.plans = [{ id: 'p1', name: 'A-101.pdf', scales: { 1: { ftPerPt: ft, label: '1/8"' } } }];
  build(t);
  return { id: 'j', mode: 'takeoff', jobType: 'commercial', takeoff: t, extras: [], discount: 0, customer: {}, payments: [] };
}

test('drawing scales: 1/8" = 1\'-0" means one inch on paper (72 points) is 8 feet', () => {
  assert.ok(Math.abs(72 * ft - 8) < 1e-9);
  const metric = T.SCALES.find(s => s.label === '1:100').ftPerPt;
  assert.ok(Math.abs(72 * metric - 100 / 12) < 1e-9, '1:100 → 1 inch = 100 inches');
});

test('geometry: lengths, closed perimeters and polygon areas', () => {
  const sq = [[0, 0], [90, 0], [90, 45], [0, 45]];
  assert.strictEqual(T.pathLength(sq, false), 225);
  assert.strictEqual(T.pathLength(sq, true), 270);
  assert.strictEqual(T.polygonArea(sq), 4050);
});

test('a room outline measures walls (perimeter × height), ceiling (area) and counts doors', () => {
  const j = job(t => {
    const [walls, ceil, doors] = t.systems;
    const room = [[0, 0], [270, 0], [270, 180], [0, 180]]; // 30 ft × 20 ft at 1/8"
    t.marks.push({ id: 'm1', systemId: walls.id, zoneId: t.zones[0].id, kind: 'line', closed: true, planId: 'p1', page: 1, pts: room, h: 10 });
    t.marks.push({ id: 'm2', systemId: ceil.id, zoneId: t.zones[0].id, kind: 'area', planId: 'p1', page: 1, pts: room });
    t.marks.push({ id: 'm3', systemId: doors.id, zoneId: t.zones[0].id, kind: 'count', planId: 'p1', page: 1, pts: [[1, 1], [2, 2], [3, 3]] });
  });
  const c = T.calc(j, S);
  const [w, ce, d] = c.systems;
  assert.ok(Math.abs(w.qty - 1000) < 0.01, '100 ft of wall × 10 ft = 1,000 sq ft, got ' + w.qty);
  assert.ok(Math.abs(w.lf - 100) < 0.01);
  assert.ok(Math.abs(ce.qty - 600) < 0.01, '30 × 20 ceiling');
  assert.strictEqual(d.qty, 3);
  // walls: 1000 sq ft × 2 coats / 250 = 8 hrs → $400 labour; 2000/350 = 5.71 gal → 1 pail + 1 gal
  assert.strictEqual(w.hours, 8);
  assert.strictEqual(w.labor, 400);
  assert.ok(w.paint > 0 && w.supplies === Math.round(w.paint * 10) / 100);
  assert.strictEqual(w.price, Math.round(w.cost * 1.1 * 1.15 * 100) / 100, 'overhead 10% then profit 15%');
});

test('typed totals work without any plan (Adobe/Bluebeam numbers)', () => {
  const j = job(t => {
    t.plans = [];
    t.marks.push({ id: 'a', systemId: t.systems[0].id, kind: 'typed', qty: 4800 });          // sq ft
    t.marks.push({ id: 'b', systemId: t.systems[0].id, kind: 'typed', qty: 120, h: 10 });    // 120 lin ft × 10 ft
    t.marks.push({ id: 'c', systemId: t.systems[0].id, kind: 'typed', qty: 200, deduct: true });
  });
  assert.strictEqual(T.calc(j, S).systems[0].qty, 4800 + 1200 - 200);
});

test('a measurement on a page without a scale is flagged, not guessed', () => {
  const j = job(t => { t.marks.push({ id: 'x', systemId: t.systems[0].id, kind: 'line', planId: 'p1', page: 2, pts: [[0, 0], [100, 0]] }); });
  const w = T.calc(j, S).systems[0];
  assert.strictEqual(w.qty, 0);
  assert.strictEqual(w.noScale, 1);
});

test('unit-price bidding: qty × $/unit, falling back to the hours price when blank', () => {
  const j = job(t => {
    t.method = 'unit';
    t.systems[0].unitPrice = 1.25;
    t.marks.push({ id: 'a', systemId: t.systems[0].id, kind: 'typed', qty: 1000 });
    t.marks.push({ id: 'b', systemId: t.systems[1].id, kind: 'typed', qty: 500 });
  });
  const c = T.calc(j, S);
  assert.strictEqual(c.systems[0].price, 1250);
  assert.strictEqual(c.systems[1].price, c.systems[1].hoursPrice);
  assert.ok(c.systems[0].perUnit > 0, 'shows the hours-based $/sq ft as a check');
});

test('the quote matches calc, splits by area exactly, and adds lift rental with markup', () => {
  const j = job(t => {
    t.zones.push({ id: 'z2', name: 'Level 2' });
    t.marks.push({ id: 'a', systemId: t.systems[0].id, zoneId: t.zones[0].id, kind: 'typed', qty: 3000 });
    t.marks.push({ id: 'b', systemId: t.systems[0].id, zoneId: 'z2', kind: 'typed', qty: 1000 });
    t.adds.push({ id: 'l', label: 'Scissor lift rental', cost: 400 });
    t.alternates.push({ id: 'alt', label: 'Paint stairwell', price: 1800 });
  });
  const c = T.calc(j, S);
  const q = P.calcJob(j, S);
  assert.strictEqual(q.roomsTotal, c.totals.systemsPrice);
  assert.strictEqual(q.extras[0].price, Math.round(400 * 1.1 * 1.15 * 100) / 100);
  assert.strictEqual(q.total, Math.round((c.totals.systemsPrice + q.extras[0].price) * 100) / 100, 'alternates are not in the total');
  j.takeoff.breakdown = 'zone';
  const qz = P.calcJob(j, S);
  assert.deepStrictEqual(qz.rooms.map(r => r.name), ['Level 1', 'Level 2']);
  assert.ok(Math.abs(qz.rooms[0].price - c.systems[0].price * 0.75) < 0.02);
  assert.ok(Math.abs(qz.roomsTotal - q.roomsTotal) < 0.001);
  assert.ok(qz.internal.hours > 0 && qz.internal.profit > 0);
});

test('residential jobs are untouched by takeoff', () => {
  const r = { mode: 'rooms', rooms: [P.newRoom(P.ROOM_TYPES[0])], extras: [], outside: [] };
  r.rooms[0].surfaces = { walls: true };
  assert.ok(P.calcJob(r, S).total > 0);
  assert.strictEqual(P.calcJob(r, S).takeoff, undefined);
});

test('Settings → Commercial: new takeoffs start from the painter\'s own rates, systems and wording', () => {
  const lib = T.defaultLibrary(S);
  lib[0].rate = 320; lib[0].price = 52; lib[0].name = 'Walls — Sherwin ProMar, 2 coats';
  const mine = Object.assign({}, S, { commercial: { laborRate: 68, overheadPct: 12, profitPct: 18, wallHeight: 9, method: 'unit', systems: lib, exclusions: 'No wallcovering' } });
  const t = T.newTakeoff(mine);
  assert.strictEqual(t.laborRate, 68); assert.strictEqual(t.overheadPct, 12); assert.strictEqual(t.profitPct, 18);
  assert.strictEqual(t.wallHeight, 9); assert.strictEqual(t.method, 'unit'); assert.strictEqual(t.exclusions, 'No wallcovering');
  assert.strictEqual(t.systems[0].rate, 320); assert.strictEqual(t.systems[0].name, 'Walls — Sherwin ProMar, 2 coats');
  assert.ok(t.systems[0].id && t.systems[0].id !== t.systems[1].id, 'fresh ids per job');
  t.systems[0].rate = 1; assert.strictEqual(mine.commercial.systems[0].rate, 320, 'editing a job never changes the saved defaults');
  // adding a preset the painter has saved uses their version
  assert.strictEqual(T.newSystem('walls_eggshell', mine, 5).rate, 320);
  // nothing saved → starting values, as before
  assert.strictEqual(T.newTakeoff(S).systems.length, 4);
  assert.strictEqual(T.newTakeoff(S).overheadPct, 10);
});

test('"Save as my default" adds or replaces a system by name', () => {
  const sys = Object.assign(T.newSystem('doors', S, 0), { rate: 1.4 });
  const c1 = T.saveToLibrary(S, sys);
  assert.strictEqual(c1.systems.find(x => x.name === sys.name).rate, 1.4);
  assert.strictEqual(c1.systems.length, 4, 'replaced the existing doors system');
  const c2 = T.saveToLibrary(Object.assign({}, S, { commercial: c1 }), Object.assign({}, sys, { name: 'Steel stairs' }));
  assert.strictEqual(c2.systems.length, 5, 'new name is added');
  assert.strictEqual(c2.systems.find(x => x.name === 'Steel stairs').id, undefined, 'no job ids stored in defaults');
});

test('custom scale typed by the painter', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b);
  near(T.parseScale('1:25').ftPerPt, 25 / 864);
  near(T.parseScale(' 1 : 25 ').ftPerPt, 25 / 864);
  near(T.parseScale('25').ftPerPt, 25 / 864);
  assert.equal(T.parseScale('1:25').label, '1:25');
  const eighth = T.SCALES.find(s => s.label === '1/8" = 1\'-0"').ftPerPt;
  near(T.parseScale('1/8" = 1\'-0"').ftPerPt, eighth);
  near(T.parseScale('1/8 in = 1 ft').ftPerPt, eighth);
  near(T.parseScale('1” = 30’').ftPerPt, 30 / 72);
  near(T.parseScale('1-1/2" = 1\'-0"').ftPerPt, 1 / 108);
  near(T.parseScale('3/32" = 1\'').ftPerPt, T.SCALES.find(s => s.label === '3/32" = 1\'-0"').ftPerPt);
  for (const bad of ['', 'abc', '0', '1:0', '1/8" =', '= 1\'']) assert.equal(T.parseScale(bad), null, bad);
  for (const m of ['1:20', '1:25', '1:250', '1:500']) assert.ok(T.SCALES.some(s => s.label === m), m);
});

test('finds the scale printed on a sheet', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b);
  const f = T.findScale('LEVEL 01 - FLOOR PLAN 1 : 125   PLOT DATE 12/3/2025 1:18 PM');
  assert.strictEqual(f.scale.label, '1:125');
  near(f.scale.ftPerPt, 125 / 864);
  const many = T.findScale('DETAIL 1 : 25  PLAN 1 : 100  PLAN 1:100  KEY 1:50');
  assert.strictEqual(many.scale.label, '1:100');
  assert.deepStrictEqual(many.others, ['1:25', '1:50']);
  assert.strictEqual(T.findScale('SCALE: 1/8" = 1\'-0"').scale.label, '1/8" = 1\'-0"');
  assert.strictEqual(T.findScale('PLOTTED 1:50 PM'), null, 'a time is not a scale');
  assert.strictEqual(T.findScale('SLOPE 1:12 RAMP'), null);
  assert.strictEqual(T.findScale('1:300').scale.label, '1:300');
  assert.ok(T.SCALES.some(s => s.label === '1:125'));
});
