/*
 * Coatwright: typed and spoken commands for the blueprint takeoff ("find PT-2", "page 3", "measure walls").
 * Pure functions (tested in Node). app.js runs the result; voice is the browser's own speech-to-text.
 *
 * parse(text, ctx) → { type, ... } where ctx = { systems: [{ id, name, measure }], zones: [{ id, name }], presets: [{ key, name }] }
 *   search { q }          scan { cat }           room { q }           sheet { q }           clear
 *   page { n }            page-rel { d }         zoom { v: in|out|fit }
 *   tool { v: measure|select|pan|scale }        system { id }         add-system { key, name }
 *   zone { id }           zone-new { name }      scale { text }        height { text }
 *   undo · finish · cancel · straight { on } · tab { v: plan|takeoff|bid|finishes } · proposal · help · unknown
 */
(function (global) {
  'use strict';

  var NUMS = { zero: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
    thirty: 30, forty: 40, fifty: 50, hundred: 100 };
  var FRACS = [[/\b(one |an |a )?sixteenth\b/g, '1/16'], [/\bthree sixteenths?\b/g, '3/16'], [/\bthree thirty-?seconds?\b/g, '3/32'],
    [/\b(one |an |a )?eighth\b/g, '1/8'], [/\bthree eighths?\b/g, '3/8'], [/\b(one |a )?quarter\b/g, '1/4'], [/\bthree quarters?\b/g, '3/4'], [/\b(one |a )?half\b/g, '1/2']];

  /** Words a phone's speech-to-text might give → digits: "page three" → "page 3", "one to one hundred" → "1 to 100". */
  function spoken(s) {
    s = ' ' + String(s || '').toLowerCase().replace(/[.!?,]+$/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'") + ' ';
    FRACS.forEach(function (f) { s = s.replace(f[0], f[1]); });
    s = s.replace(/\b(one|won) (hundred)\b/g, '100').replace(/\b(twenty|thirty|forty|fifty) (one|two|three|four|five|six|seven|eight|nine)\b/g, function (m, a, b) { return String(NUMS[a] + NUMS[b]); });
    s = s.replace(/\b(page|level|floor|sheet|number|height|scale|go to|suite) (zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)\b/g,
      function (m, a, b) { return a + ' ' + NUMS[b]; });
    s = s.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty) (feet|foot|ft|metres?|meters?|m)\b/g,
      function (m, a, b) { return NUMS[a] + ' ' + b; });
    // "p t 2", "pt two" → "pt 2"; "w c 1" → "wc 1"
    s = s.replace(/\b([a-z]) ([a-z]) (\d|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, function (m, a, b, c) { return a + b + ' ' + (NUMS[c] !== undefined ? NUMS[c] : c); });
    s = s.replace(/\b(pt|wc|act|clg|wt|ep|vwc|frp|pnt|acc) (zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, function (m, a, b) { return a + ' ' + NUMS[b]; });
    return s.replace(/\s+/g, ' ').trim();
  }

  function stem(w) { return w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1'); }
  function words(s) { return String(s || '').toLowerCase().replace(/[—–\-\/(),.&]+/g, ' ').split(/\s+/).filter(Boolean).map(stem); }
  var STOP = { the: 1, a: 1, an: 1, and: 1, of: 1, to: 1, for: 1, on: 1, coat: 1, '2': 1, both: 1, side: 1, other: 1, paint: 1 };
  /** The list entry whose name shares the most words with what was said (or null). */
  function best(list, said, nameOf) {
    var want = words(said).filter(function (w) { return !STOP[w]; }), top = null, topScore = 0;
    if (!want.length) return null;
    (list || []).forEach(function (x) {
      var have = words(nameOf(x)), score = 0;
      want.forEach(function (w) { if (have.indexOf(w) !== -1) score += 2; else if (w.length > 3 && have.some(function (h) { return h.indexOf(w) === 0 || w.indexOf(h) === 0 && h.length > 3; })) score += 1; });
      if (score > topScore) { topScore = score; top = x; }
    });
    return top;
  }
  // everyday words painters say → paint system words
  var ALIAS = { wall: 'walls', ceiling: 'ceilings', ceilings: 'ceilings', lid: 'ceilings', door: 'doors', frame: 'frames', base: 'baseboard', trim: 'trim', railing: 'handrails', rail: 'handrails', block: 'cmu', floor: 'floor' };
  function aliased(s) { return words(s).map(function (w) { return ALIAS[w] || w; }).join(' '); }

  function parse(text, ctx) {
    ctx = ctx || {};
    var s = spoken(text), m;
    if (!s) return { type: 'unknown' };
    s = s.replace(/^(please |can you |could you |hey coatwright,? |coatwright,? |ok |okay )+/, '').replace(/ please$/, '');

    if (/^(help|commands|what can i (say|do)|\?)$/.test(s)) return { type: 'help' };
    if (/^(undo|undo (that|last( one| measurement)?)|oops|take (that|it) back)$/.test(s)) return { type: 'undo' };
    if (/^(finish|done|close( it| the room| shape)?|finish (it|that|the room|shape)|that'?s it)$/.test(s)) return { type: 'finish' };
    if (/^(cancel|stop|never ?mind|escape)$/.test(s)) return { type: 'cancel' };
    if (/^(clear|clear (the )?(highlights?|search|results)|hide (the )?(highlights?|results)|stop highlighting)$/.test(s)) return { type: 'clear' };

    // a room by its number ("find room 144", "go to room 2-10")
    if ((m = s.match(/^(find|show|go to|where is|search( for)?) room (number )?([a-z]{0,2}-?\d{1,4}[a-z]?)$/))) return { type: 'room', q: m[4].toUpperCase() };

    // finishes scan
    if (/^(scan|analy[sz]e|read|check)( (the|this|for|all))*( (finish(es)?|drawings?|plans?|sheets?|set|blueprints?|pdf))+$/.test(s) ||
      /^(finish(es)?|what finish(es)?( are there| are on (it|this|the plans?))?|find (all )?(the )?finish(es)?|show (me )?(all )?(the )?finish(es)?|finish schedule)$/.test(s)) return { type: 'scan', cat: '' };
    if (/^((scan|find|show|list|read)( me)?( (the|all))* )?(rooms?|room list|room areas?)( (on|in) (the|this) (plans?|drawings?))?$/.test(s)) return { type: 'scan', cat: 'rooms' };
    if ((m = s.match(/^(scan|find|show|list|what are)( me)?( (the|all))* (wall types?|ceiling types?|wall ?coverings?|accent (colou?rs?|walls?)|paint colou?rs?|special coatings?)( are there)?$/))) {
      var c = m[5];
      return { type: 'scan', cat: /wall type/.test(c) ? 'walltype' : /ceiling/.test(c) ? 'ceiling' : /covering/.test(c) ? 'wallcovering' : /special/.test(c) ? 'special' : 'paint' };
    }

    // pages & sheets
    if (/^(next|next page|page down|forward)$/.test(s)) return { type: 'page-rel', d: 1 };
    if (/^(previous|prev|back|last page|previous page|page up|go back)$/.test(s)) return { type: 'page-rel', d: -1 };
    if ((m = s.match(/^(go to |open |show )?(page|pg\.?|p\.?) ?(\d{1,4})$/))) return { type: 'page', n: +m[3] };
    if ((m = s.match(/^(go to |open |show )?(sheet|drawing|dwg\.?) ?(.+)$/))) return { type: 'sheet', q: m[3].toUpperCase().replace(/\s*-\s*|\s+(?=\d)/, '-').replace(/\s+/g, '') };

    // zoom & tools
    if (/^(zoom in|closer|bigger|enlarge|magnify)$/.test(s)) return { type: 'zoom', v: 'in' };
    if (/^(zoom out|further|smaller|farther)$/.test(s)) return { type: 'zoom', v: 'out' };
    if (/^(fit|fit (the )?(page|sheet|plan|screen)|zoom (to )?fit|whole (page|sheet|plan)|reset (zoom|view))$/.test(s)) return { type: 'zoom', v: 'fit' };
    if (/^(select|select tool|pick|edit)$/.test(s)) return { type: 'tool', v: 'select' };
    if (/^(move|pan|hand|move tool|drag)$/.test(s)) return { type: 'tool', v: 'pan' };
    if (/^(measure|measure tool|draw)$/.test(s)) return { type: 'tool', v: 'measure' };
    if (/^(straight|straight lines?|ortho)( on)?$/.test(s)) return { type: 'straight', on: true };
    if (/^(straight|straight lines?|ortho) off$|^(free|freehand)$/.test(s)) return { type: 'straight', on: false };

    // scale & wall height
    if ((m = s.match(/^(set (the )?)?scale( is| to| of|:)? (.+)$/)) || (m = s.match(/^(.+?) (scale)$/))) {
      var raw = (m[4] || m[1]).trim();
      if (/^(set|calibrate|measure|known dimension)$/.test(raw)) return { type: 'tool', v: 'scale' };
      raw = raw.replace(/ (inch(es)?|in)\b/, '"').replace(/^(\d+(\.\d+)?|\d+\/\d+)"? (equals|=) /, '$1" = ').replace(/ (to|in|:) /, ':').replace(/ (foot|feet|ft)$/, "'");
      if (/^\d+(\.\d+)?\s*:\s*\d+$/.test(raw)) raw = raw.replace(/\s/g, '');
      else if (/^\d+\/\d+"?$/.test(raw)) raw = raw.replace(/"?$/, '"') + " = 1'-0\"";
      return { type: 'scale', text: raw };
    }
    if (/^(set (the )?scale|calibrate)$/.test(s)) return { type: 'tool', v: 'scale' };
    if ((m = s.match(/^(set )?(the )?(wall )?height( is| to|:)? (.+?)$/)) || (m = s.match(/^(.+?) (high )?walls?$/)) && /^\d/.test(m[1])) {
      var hv = (m[5] || m[1]).replace(/\s*(feet|foot|ft|')\s*$/, '').replace(/\s*(metres?|meters?|m)\s*$/, '');
      if (/^\d+(\.\d+)?$/.test(hv) || /^\d+'\s?\d+"?$/.test(hv)) return { type: 'height', text: hv };
    }

    // tabs
    if (/^((show|open|go to) )?(the )?(bid|price|pricing|totals?)$/.test(s)) return { type: 'tab', v: 'bid' };
    if (/^((show|open|go to) )?(the )?(takeoff|list|takeoff list|measurements|quantities)$/.test(s)) return { type: 'tab', v: 'takeoff' };
    if (/^((show|open|go to) )?(the )?(plan|drawing|blueprint|pdf)$/.test(s)) return { type: 'tab', v: 'plan' };
    if (/^((show|open|go to) )?(the )?(finishes panel|find panel|search panel)$/.test(s)) return { type: 'tab', v: 'finishes' };
    if (/^((show|open|preview|send|make) )?(the )?proposal$/.test(s)) return { type: 'proposal' };

    // floors / areas
    if ((m = s.match(/^((switch|go|change) to |use )?(the )?(level|floor|suite|zone|area|unit|stairwell|basement|ground floor|main floor|penthouse|roof)( .*)?$/))) {
      var zname = (m[4] + (m[5] || '')).trim(), tail = (m[5] || '').trim(), z;
      if (/^(zone|area)$/.test(m[4]) && tail) zname = tail;
      z = (ctx.zones || []).find(function (x) { return x.name.toLowerCase() === zname; }) || ((/\d/.test(zname)) ? null : best(ctx.zones, zname, function (x) { return x.name; }));
      if (!z && /\d/.test(zname)) z = (ctx.zones || []).find(function (x) { return words(x.name).join(' ') === words(zname).join(' '); });
      if (z) return { type: 'zone', id: z.id };
      if (m[4] === 'floor' && !/^[a-z]?\d/.test(tail)) { /* "floor", "floor epoxy": a paint system, handled below */ }
      else return { type: 'zone-new', name: zname.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) };
    }

    if ((m = s.match(/^(add|new|create)( a| an)?( new)? (level|floor|suite|zone|area|unit|stairwell) ?(.*)$/)) && (m[4] !== 'floor' || /^[a-z]?\d/.test(m[5]))) {
      var zn = /^(zone|area)$/.test(m[4]) && m[5] ? m[5] : (m[4] + ' ' + m[5]).trim();
      return { type: 'zone-new', name: zn.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) };
    }

    // add a paint system
    if ((m = s.match(/^(add|new|create)( a| an)?( new)?( paint)? (system|item|line)( for)?:? (.+)$/)) || (m = s.match(/^(add|new|create)( a| an)?( new)?() ()()(.+)$/))) {
      var what = m[7].trim(), p = best(ctx.presets, aliased(what), function (x) { return x.name; });
      var exact = p && words(what).every(function (w) { return STOP[w] || words(aliased(p.name)).indexOf(w) !== -1 || words(p.name).indexOf(w) !== -1; });
      if (p && exact) return { type: 'add-system', key: p.key, name: '' };
      return { type: 'add-system', key: /ceiling|area|floor|deck|soffit/.test(what) ? 'custom_area' : /door|frame|each|count/.test(what) ? 'custom_count' : /trim|base|rail|length/.test(what) ? 'custom_wall' : 'custom_wall',
        name: what.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) };
    }

    // search
    if ((m = s.match(/^(search for|look for|show me where|where is|where are|where's|find|search|locate|highlight|show me|show)( me)?( the| all)? (.+)$/))) {
      return { type: 'search', q: m[4].replace(/^(word |text |code )/, '').toUpperCase().replace(/^([A-Z]{1,4}) (\d)/, '$1-$2') };
    }

    // measure / count a paint system: "measure walls", "count doors", "ceilings", "PT-2"
    var sysWords = s.replace(/^(measure|count|use|switch to|select|do|now|start|draw|trace|tap)( the| all)? /, '');
    var counting = /^count /.test(s);
    var cands = (ctx.systems || []).filter(function (x) { return !counting || x.measure === 'count'; });
    var sys = best(cands.length ? cands : ctx.systems, aliased(sysWords), function (x) { return aliased(x.name); });
    if (sys) return { type: 'system', id: sys.id };

    // a code on its own ("PT-2", "WC 1"): search for it
    if (/^[a-z]{1,4}[ -]?\d{1,3}[a-z]?$/.test(s)) return { type: 'search', q: s.toUpperCase().replace(/^([A-Z]{1,4})[ -]?/, '$1-') };
    return { type: 'unknown', text: s };
  }

  var HELP = [
    ['find PT-2', 'highlight every PT-2 on the drawings'],
    ['scan finishes', 'list paint colours, wall coverings, wall & ceiling types'],
    ['show rooms', 'every room on the plans with its area'],
    ['go to sheet A-201 · page 3 · next', 'move between sheets'],
    ['measure walls · count doors · ceilings', 'pick the paint system to measure'],
    ['add wall covering', 'add a new paint system'],
    ['scale 1/8 · scale 1:100', 'set the drawing scale'],
    ['wall height 12', 'change the wall height'],
    ['level 2 · suite 200', 'switch floor or area'],
    ['zoom in · zoom out · fit', 'zoom the plan'],
    ['undo · finish · cancel', 'while measuring'],
    ['show bid · proposal', 'see the price']
  ];

  var api = { parse: parse, spoken: spoken, best: best, HELP: HELP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Commands = api;
})(this);
