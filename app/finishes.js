/*
 * Coatwright: read the words printed on a PDF drawing set to find finishes and search the sheets.
 * Pure functions (tested in Node). The PDF text comes from pdf.js in app.js; nothing leaves the device.
 *
 * A page is { page, items: [{ str, x, y, ux, uy, w, h }] }:
 *   x, y    where the text starts (its baseline), in the same page units as the takeoff marks
 *   ux, uy  the direction the text runs (1, 0 for normal text; rotated sheets differ)
 *   w, h    text length and height in page units
 */
(function (global) {
  'use strict';

  // What to look for, by category. Codes are the tags printed on plans and legends ("PT-2", "WC-1", "ACT-1").
  // Words are plain-language notes ("accent wall", "vinyl wall covering").
  var CATS = [
    { key: 'paint', label: 'Paint & accent colours', icon: '🎨',
      codes: /\b(PT|PNT|ACC)\s?-?\s?(\d{1,3}[A-Z]?)\b/g,
      words: [['Accent wall / colour', /\bACCENT\b|\bFEATURE\s+WALL\b/i], ['Paint colour (brand code)', /\b(SW|BM)\s?-?\s?\d{3,4}\b|\bSHERWIN|\bBENJAMIN\s+MOORE|\bPPG\s?\d{3,4}/i, 1],
        ['Paint (general note)', /\bPAINT(ED)?\b/i, 1]] },
    { key: 'wallcovering', label: 'Wall coverings', icon: '🧻',
      codes: /\b(WC|VWC|TWC|WCV|FRP)\s?-?\s?(\d{1,3}[A-Z]?)\b/g,
      words: [['Wall covering', /\bWALL\s*-?\s*COVERINGS?\b|\bWALLCOVERINGS?\b/i], ['Wallpaper', /\bWALL\s*PAPER\b/i], ['Vinyl wall covering', /\bVINYL\s+WALL/i],
        ['FRP panels', /\bFRP\b|\bFIBERGLASS\s+REINFORCED/i], ['Mural / graphics', /\bMURAL\b|\bSUPERGRAPHIC/i]] },
    { key: 'walltype', label: 'Wall types', icon: '🧱',
      codes: /\b(WT|WALL\s+TYPE|PARTITION\s+TYPE)\s?-?\s?([A-Z]?\d{1,3}[A-Z]?)\b/g,
      words: [['Drywall (GWB / gypsum board)', /\bGWB\b|\bGYP(SUM)?\.?\s*(BD|BOARD)\b|\bDRYWALL\b/i, 1], ['CMU / concrete block', /\bCMU\b|\bCONCRETE\s+BLOCK|\bMASONRY\b/i],
        ['Concrete walls', /\bCONC(RETE)?\.?\s+WALL/i], ['Moisture / abuse resistant board', /\bMOISTURE\s+RESISTANT|\bABUSE\s+RESISTANT|\bIMPACT\s+RESISTANT|\bM\.?R\.?\s+GWB/i]] },
    { key: 'ceiling', label: 'Ceiling types', icon: '⬜',
      codes: /\b(ACT|CLG)\s?-?\s?(\d{1,3}[A-Z]?)\b/g,
      words: [['Acoustic ceiling tile', /\bACOUSTIC(AL)?\s+(CEILING\s+)?(TILE|PANEL)|\bACT\b|\bSUSPENDED\s+CEILING|\bLAY-?\s?IN\b/i],
        ['Drywall ceiling', /\b(GWB|GYP(SUM)?\.?\s*(BD|BOARD)?|DRYWALL)\s+(CEILING|CLG)|\b(CEILING|CLG)\s*[:\-]?\s*(GWB|GYP)/i],
        ['Exposed structure / open ceiling', /\bEXPOSED\s+(STRUCTURE|DECK|CEILING|JOISTS?)|\bOPEN\s+TO\s+(STRUCTURE|DECK|ABOVE)/i],
        ['Bulkheads & soffits', /\bBULKHEADS?\b|\bSOFFITS?\b/i], ['Ceiling types noted', /\bCEILING\s+TYPES?\b/i, 1]] },
    { key: 'special', label: 'Special coatings', icon: '🧪',
      codes: /\b(EP|EPX|HPC)\s?-?\s?(\d{1,3}[A-Z]?)\b/g,
      words: [['Epoxy', /\bEPOXY\b/i], ['Dryfall', /\bDRY\s*-?\s*FALL\b/i], ['Intumescent / fire coating', /\bINTUMESCENT\b|\bFIRE\s*-?\s*RETARDANT\s+(PAINT|COATING)/i],
        ['Elastomeric', /\bELASTOMERIC\b/i], ['Anti-graffiti', /\bANTI\s*-?\s*GRAFFITI\b/i], ['Sealer / stain', /\bSEALER\b|\bSTAIN(ED)?\b/i]] }
  ];
  var SCHEDULE = /\b(ROOM\s+)?FINISH(ES)?\s+(SCHEDULE|LEGEND|PLAN)\b|\bFINISH\s+KEY\b|\bMATERIALS?\s+(SCHEDULE|LEGEND)\b|\bPAINT\s+SCHEDULE\b/i;

  function round(n) { return Math.round(n * 100) / 100; }
  function trimDesc(s) {
    s = String(s || '').replace(/^[\s:=–—\-.,;|]+/, '').replace(/\s+/g, ' ').trim();
    if (s.length > 70) s = s.slice(0, 68).replace(/\s+\S*$/, '') + '…';
    return /[A-Za-z]{3}/.test(s) ? s : '';
  }
  /** "pt 2", "PT2", "PT - 2" → "PT-2" */
  function normCode(prefix, num) { return prefix.replace(/\s+/g, ' ').toUpperCase() + '-' + num.toUpperCase(); }

  /** A page's text as one string, with where each item starts and ends in it. */
  function pageText(pg) {
    var s = '', map = [];
    (pg.items || []).forEach(function (it, i) {
      if (!it.str) return;
      if (s) s += ' ';
      map.push({ a: s.length, b: s.length + it.str.length, i: i });
      s += it.str;
    });
    return { s: s, map: map };
  }

  /** The outline (4 corners) of characters a..b of one text item, a little taller than the letters. */
  function box(it, a, b) {
    var n = it.str.length || 1, ux = it.ux, uy = it.uy, upx = uy, upy = -ux; // "up" on the page (y grows downward)
    var h = it.h || 8, s0 = it.w * a / n, s1 = it.w * b / n, d = h * 0.25, t = h * 1.05;
    var bx = it.x - upx * d, by = it.y - upy * d;
    return [[bx + ux * s0, by + uy * s0], [bx + ux * s1, by + uy * s1],
      [bx + ux * s1 + upx * (d + t), by + uy * s1 + upy * (d + t)], [bx + ux * s0 + upx * (d + t), by + uy * s0 + upy * (d + t)]]
      .map(function (p) { return [round(p[0]), round(p[1])]; });
  }
  /** Outlines for a match from character A to B of the page text (it may cross several items). */
  function boxesFor(pg, pt, A, B) {
    var out = [];
    pt.map.forEach(function (m) {
      if (m.b <= A || m.a >= B) return;
      out.push(box(pg.items[m.i], Math.max(0, A - m.a), Math.min(m.b - m.a, B - m.a)));
    });
    return out;
  }
  function boxHeight(bx) { return Math.hypot(bx[3][0] - bx[0][0], bx[3][1] - bx[0][1]); }

  /** Text lines on a page (items on the same baseline), left to right, for reading legends and schedules. */
  function lines(pg) {
    var groups = [];
    (pg.items || []).forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var upx = it.uy, upy = -it.ux, perp = it.x * upx + it.y * upy, along = it.x * it.ux + it.y * it.uy, tol = Math.max(1.5, (it.h || 8) * 0.45);
      var g = groups.find(function (g) { return Math.abs(g.ux - it.ux) < 0.05 && Math.abs(g.uy - it.uy) < 0.05 && Math.abs(g.perp - perp) < tol; });
      if (!g) { g = { ux: it.ux, uy: it.uy, perp: perp, parts: [] }; groups.push(g); }
      g.parts.push({ along: along, str: it.str, end: along + it.w, h: it.h || 8 });
    });
    return groups.map(function (g) {
      g.parts.sort(function (a, b) { return a.along - b.along; });
      var s = '', last = null;
      g.parts.forEach(function (p) {
        // a wide gap between words is a new table column: keep it as a separator so descriptions stop there
        if (last) s += p.along - last.end > p.h * 3.5 ? ' | ' : ' ';
        s += p.str; last = p;
      });
      return s.replace(/\s+/g, ' ').trim();
    });
  }

  /**
   * Find the finishes printed on the drawings.
   * pages: [{ page, items }] → {
   *   cats: [{ key, label, icon, found: [{ id, kind: 'code'|'word', label, desc, count, pages: [n] }] }],
   *   schedules: [page numbers that look like a finish schedule or legend],
   *   textPages, blankPages: [pages with no readable text (scanned images)]
   * }
   */
  function scan(pages) {
    var cats = CATS.map(function (c) { return { key: c.key, label: c.label, icon: c.icon, found: [] }; });
    var schedules = [], blank = [], textPages = 0;
    (pages || []).forEach(function (pg) {
      var pt = pageText(pg);
      if (!pt.s.replace(/\s/g, '')) { blank.push(pg.page); return; }
      textPages++;
      if (SCHEDULE.test(pt.s.replace(/\b(SEE|REFER TO|PER)\s+(THE\s+)?(ROOM\s+)?(FINISH|PAINT|MATERIALS?)\s+(SCHEDULES?|LEGEND|KEY)/gi, ''))) schedules.push(pg.page);
      var lns = lines(pg);
      CATS.forEach(function (def, ci) {
        var cat = cats[ci], m, seen = {};
        def.codes.lastIndex = 0;
        while ((m = def.codes.exec(pt.s))) {
          var prefix = m[1].replace(/\s+/g, ' ').toUpperCase();
          var code = normCode(prefix === 'WALL TYPE' || prefix === 'PARTITION TYPE' ? 'WT' : prefix, m[2]);
          var f = cat.found.find(function (x) { return x.id === code; });
          if (!f) { f = { id: code, kind: 'code', label: code, desc: '', count: 0, pages: [] }; cat.found.push(f); }
          f.count++;
          if (f.pages.indexOf(pg.page) === -1) f.pages.push(pg.page);
          if (!seen[code]) {
            seen[code] = 1;
            // a description: the words after the code on the same line (legends and finish schedules)
            var re = new RegExp('(^|[^A-Z0-9])' + prefix.replace(/ /g, '\\s+') + '\\s?-?\\s?' + m[2] + '(?![0-9A-Z])(.*)$', 'i');
            lns.forEach(function (ln) {
              var lm = ln.match(re); if (!lm) return;
              var desc = trimDesc(lm[2].split(' | ').filter(function (x) { return x.trim() && !/^([A-Z]{1,4}\s?-?\s?\d{1,3}[A-Z]?[\s\/,]*)+$/i.test(x.trim()); }).slice(0, 3).join(' · ')
                .split(new RegExp('\\b' + prefix.replace(/ /g, '\\s+') + '\\s?-?\\s?\\d'))[0]);
              if (desc.length > f.desc.length) f.desc = desc;
            });
          }
        }
        def.words.forEach(function (w) {
          var g = new RegExp(w[1].source, 'gi'), n = 0;
          while (g.exec(pt.s)) n++;
          if (!n) return;
          var id = def.key + ':' + w[0], f = cat.found.find(function (x) { return x.id === id; });
          if (!f) { f = { id: id, kind: 'word', label: w[0], desc: '', count: 0, pages: [], re: w[1].source, noAdd: !!w[2] }; cat.found.push(f); }
          f.count += n;
          if (f.pages.indexOf(pg.page) === -1) f.pages.push(pg.page);
        });
      });
    });
    cats.forEach(function (c) {
      c.found.sort(function (a, b) {
        if (a.kind !== b.kind) return a.kind === 'code' ? -1 : 1;
        if (a.kind === 'code') return a.label.localeCompare(b.label, 'en', { numeric: true });
        return b.count - a.count;
      });
    });
    return { cats: cats, schedules: schedules, textPages: textPages, blankPages: blank };
  }

  /** Turn what the painter typed into a forgiving search: "pt-2" finds "PT2", "PT - 2"; spaces match any spacing. */
  function queryRegex(q) {
    q = String(q || '').trim().replace(/[“”"']/g, '');
    if (!q) return null;
    var m = q.match(/^([A-Za-z]{1,4})\s*-?\s*(\d{1,3}[A-Za-z]?)$/); // a code
    if (m) { var rc = new RegExp('(^|[^A-Z0-9])(' + m[1] + '\\s?-?\\s?' + m[2] + ')(?![0-9A-Z])', 'gi'); rc.pre = true; return rc; }
    var src = q.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&').replace(/\s*-\s*/g, '\\s*-?\\s*').replace(/\s+/g, '\\s+');
    return new RegExp(src, 'gi');
  }

  /**
   * Every place a search (text, or a regex source) appears.
   * → [{ page, boxes: [[4 corners]], size }] in page order (size = letter height, to spot big sheet titles).
   */
  function search(pages, q, isRegex) {
    var re = isRegex ? new RegExp(q, 'gi') : queryRegex(q), hits = [];
    if (!re) return hits;
    (pages || []).forEach(function (pg) {
      var pt = pageText(pg), m;
      re.lastIndex = 0;
      while ((m = re.exec(pt.s))) {
        if (!m[0]) { re.lastIndex++; continue; }
        var a = m.index + (re.pre ? m[1].length : 0), b = m.index + m[0].length;
        var bx = boxesFor(pg, pt, a, b);
        if (bx.length) hits.push({ page: pg.page, boxes: bx, size: Math.max.apply(null, bx.map(boxHeight)) });
      }
    });
    return hits;
  }

  /** The page a sheet number ("A-201") is on: where it's printed biggest (the title block). */
  function sheetPage(pages, sheet) {
    var hits = search(pages, sheet);
    if (!hits.length) return 0;
    return hits.slice().sort(function (a, b) { return b.size - a.size; })[0].page;
  }

  /** Which paint system to start from when adding a found finish to the takeoff. */
  function presetFor(catKey, f) {
    var t = (f.label + ' ' + (f.desc || '')).toUpperCase();
    if (/EPOXY/.test(t)) return 'epoxy';
    if (/DRY\s*-?\s*FALL/.test(t)) return 'deck_dryfall';
    if (/CMU|BLOCK/.test(t)) return 'cmu';
    if (catKey === 'ceiling') return /GWB|GYP|DRYWALL/.test(t) || f.kind === 'word' && /Drywall/.test(f.label) ? 'ceilings_flat' : 'custom_area';
    if (/CEILING|CLG|SOFFIT|BULKHEAD/.test(t)) return 'custom_area';
    if (/SEMI|WASHROOM|CORRIDOR/.test(t)) return 'walls_semigloss';
    if (catKey === 'special') return 'custom_area';
    return 'custom_wall';
  }
  /** The name for that new paint system: "PT-2 — SW 6258 Tricorn Black, eggshell" or "Wall covering". */
  function systemName(f) {
    return f.kind === 'code' ? f.label + (f.desc ? ' — ' + f.desc : '') : f.label;
  }

  var api = { CATS: CATS, scan: scan, search: search, sheetPage: sheetPage, queryRegex: queryRegex, presetFor: presetFor, systemName: systemName, lines: lines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Finishes = api;
})(this);
