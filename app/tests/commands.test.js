const test = require('node:test');
const assert = require('node:assert');
const C = require('../commands.js');
const T = require('../takeoff.js');

const ctx = {
  systems: [
    { id: 's1', name: 'Walls — eggshell, 2 coats', measure: 'wall' },
    { id: 's2', name: 'Ceilings — flat (drywall)', measure: 'area' },
    { id: 's3', name: 'Doors — both sides', measure: 'count' },
    { id: 's4', name: 'Hollow metal door frames', measure: 'count' },
    { id: 's5', name: 'PT-2 — SW 6258 Tricorn Black', measure: 'wall' }
  ],
  zones: [{ id: 'z1', name: 'Level 1' }, { id: 'z2', name: 'Suite 200' }],
  presets: T.SYSTEM_PRESETS.map(p => ({ key: p.key, name: p.name }))
};
const p = (s) => C.parse(s, ctx);

test('search and finishes', () => {
  assert.deepStrictEqual(p('find PT-2'), { type: 'search', q: 'PT-2' });
  assert.deepStrictEqual(p('where is wc 1'), { type: 'search', q: 'WC-1' });
  assert.deepStrictEqual(p('Find p t two'), { type: 'search', q: 'PT-2' });
  assert.deepStrictEqual(p('search for vinyl wall covering'), { type: 'search', q: 'VINYL WALL COVERING' });
  assert.deepStrictEqual(p('ACT-1'), { type: 'search', q: 'ACT-1' });
  assert.strictEqual(p('scan finishes').type, 'scan');
  assert.strictEqual(p('Analyze the drawings').type, 'scan');
  assert.strictEqual(p('what finishes are there').type, 'scan');
  assert.deepStrictEqual(p('find the wall types'), { type: 'scan', cat: 'walltype' });
  assert.deepStrictEqual(p('show me ceiling types'), { type: 'scan', cat: 'ceiling' });
  assert.deepStrictEqual(p('find accent colors'), { type: 'scan', cat: 'paint' });
  assert.deepStrictEqual(p('list wall coverings'), { type: 'scan', cat: 'wallcovering' });
  assert.strictEqual(p('clear highlights').type, 'clear');
});

test('pages, sheets, zoom, tools', () => {
  assert.deepStrictEqual(p('page 3'), { type: 'page', n: 3 });
  assert.deepStrictEqual(p('go to page three'), { type: 'page', n: 3 });
  assert.deepStrictEqual(p('next page'), { type: 'page-rel', d: 1 });
  assert.deepStrictEqual(p('previous'), { type: 'page-rel', d: -1 });
  assert.deepStrictEqual(p('go to sheet A 201'), { type: 'sheet', q: 'A-201' });
  assert.deepStrictEqual(p('sheet a-101'), { type: 'sheet', q: 'A-101' });
  assert.deepStrictEqual(p('zoom in'), { type: 'zoom', v: 'in' });
  assert.deepStrictEqual(p('Zoom out.'), { type: 'zoom', v: 'out' });
  assert.deepStrictEqual(p('fit page'), { type: 'zoom', v: 'fit' });
  assert.deepStrictEqual(p('select'), { type: 'tool', v: 'select' });
  assert.deepStrictEqual(p('undo'), { type: 'undo' });
  assert.deepStrictEqual(p('done'), { type: 'finish' });
  assert.deepStrictEqual(p('cancel'), { type: 'cancel' });
  assert.deepStrictEqual(p('straight lines'), { type: 'straight', on: true });
  assert.deepStrictEqual(p('help'), { type: 'help' });
});

test('scale and wall height', () => {
  assert.deepStrictEqual(p('scale 1/8'), { type: 'scale', text: '1/8" = 1\'-0"' });
  assert.deepStrictEqual(p('set scale to one eighth'), { type: 'scale', text: '1/8" = 1\'-0"' });
  assert.deepStrictEqual(p('scale 1 to 100'), { type: 'scale', text: '1:100' });
  assert.deepStrictEqual(p('scale 1:50'), { type: 'scale', text: '1:50' });
  assert.deepStrictEqual(p('quarter inch scale'), { type: 'scale', text: '1/4" = 1\'-0"' });
  for (const s of ['scale 1/8', 'scale 1 to 100', 'quarter inch scale', 'scale 3/16']) assert.ok(T.parseScale(p(s).text), s);
  assert.deepStrictEqual(p('set scale'), { type: 'tool', v: 'scale' });
  assert.deepStrictEqual(p('wall height 12'), { type: 'height', text: '12' });
  assert.deepStrictEqual(p('set the height to twelve feet'), { type: 'height', text: '12' });
  assert.deepStrictEqual(p('14 foot walls'), { type: 'height', text: '14' });
});

test('paint systems, zones and tabs', () => {
  assert.deepStrictEqual(p('measure walls'), { type: 'system', id: 's1' });
  assert.deepStrictEqual(p('ceilings'), { type: 'system', id: 's2' });
  assert.deepStrictEqual(p('count doors'), { type: 'system', id: 's3' });
  assert.deepStrictEqual(p('count frames'), { type: 'system', id: 's4' });
  assert.deepStrictEqual(p('use tricorn black'), { type: 'system', id: 's5' });
  assert.deepStrictEqual(p('add epoxy floor'), { type: 'add-system', key: 'epoxy', name: '' });
  assert.deepStrictEqual(p('add wall covering'), { type: 'add-system', key: 'custom_wall', name: 'Wall Covering' });
  assert.deepStrictEqual(p('add handrails'), { type: 'add-system', key: 'handrails', name: '' });
  assert.deepStrictEqual(p('suite 200'), { type: 'zone', id: 'z2' });
  assert.deepStrictEqual(p('switch to level one'), { type: 'zone', id: 'z1' });
  assert.deepStrictEqual(p('level 2'), { type: 'zone-new', name: 'Level 2' });
  assert.deepStrictEqual(p('add level 3'), { type: 'zone-new', name: 'Level 3' });
  assert.deepStrictEqual(p('show bid'), { type: 'tab', v: 'bid' });
  assert.deepStrictEqual(p('proposal'), { type: 'proposal' });
  assert.strictEqual(p('banana smoothie').type, 'unknown');
});

test('rooms: list them, or jump to one by number', () => {
  const P = t => C.parse(t, { systems: [], zones: [] });
  assert.deepStrictEqual(P('show rooms'), { type: 'scan', cat: 'rooms' });
  assert.deepStrictEqual(P('list the rooms'), { type: 'scan', cat: 'rooms' });
  assert.deepStrictEqual(P('find room 144'), { type: 'room', q: '144' });
  assert.deepStrictEqual(P('go to room 116A'), { type: 'room', q: '116A' });
});
