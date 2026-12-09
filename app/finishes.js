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
    // a description starts with a word, not a bracket or "FOR C-3" (codes listed inside another note)
    if (/^[)(\],]|^(FOR|AND|OR|TO|AT|WITH|SEE|REFER|PER)\b/i.test(s)) return '';
    return /[A-Za-z]{3}/.test(s) ? s : '';
  }
  /** "CONCRETE BLOCK WALL" → "Concrete block wall" (keeps short codes like GWB, CMU and sizes like 124MM) */
  function titleCase(s) {
    s = String(s || '').toLowerCase().replace(/\b(gwb|cmu|frr|stc|ulc|nlt|wpm|mtl|hr)\b/g, function (w) { return w.toUpperCase(); }).replace(/(\d)mm\b/g, '$1 mm');
    return s.charAt(0).toUpperCase() + s.slice(1);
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

  // ----- Assembly types: the legend sheet names each tag ("P1A - CONCRETE BLOCK WALL", "C-4 - ACOUSTIC DRYWALL CEILING") -----
  var TYPE_DEF = /^([A-Z]{1,3}-?\d{1,2}[A-Za-z]?)\s*[-–—:]\s+([A-Z0-9].{3,})$/;
  var TYPE_KIND = [['skip', /\bROOF\b|\bFLOOR\b|\bSLAB\b|\bDECK\b|\bPAVERS?\b|\bMEZZANINE\b/i],
    ['ceiling', /\bCEILING|\bSOFFIT|\bBULKHEAD|\bBAFFLE/i],
    ['walltype', /\bWALL\b|\bPARTITION|\bFURRING|\bCLADDING|\bPANEL|\bSHAFT|\bCMU\b|\bBLOCK\b|\bMASONRY|\bGWB\b|\bGYPSUM/i]];
  function typeKind(name) { for (var i = 0; i < TYPE_KIND.length; i++) if (TYPE_KIND[i][1].test(name)) return TYPE_KIND[i][0]; return ''; }
  function codeRe(code) {
    var m = code.match(/^([A-Z]{1,3})-?(\d{1,2})([A-Za-z]?)$/i);
    return new RegExp('(^|[^A-Z0-9-])(' + m[1] + '-?' + m[2] + m[3] + ')(?![A-Z0-9])', 'gi');
  }
  /**
   * Wall and ceiling types named on a legend sheet, and how often each tag appears on the other sheets.
   * → [{ code, name, kind: 'walltype'|'ceiling', legend: page, count, pages }]
   */
  function types(pages) {
    var defs = [], seen = {};
    (pages || []).forEach(function (pg) {
      var here = [];
      lines(pg).forEach(function (ln) {
        ln.split(' | ').forEach(function (seg) {
          var m = seg.trim().match(TYPE_DEF); if (!m) return;
          var code = m[1].toUpperCase(), name = m[2].replace(/(\s+(FRR|STC|ULC\S*|MIN\.?|R VALUE))+\s*$/i, '').trim(), kind = typeKind(name);
          if (!kind || kind === 'skip' || seen[code]) return;
          here.push({ code: code, name: name, kind: kind, legend: pg.page, count: 0, pages: [] });
        });
      });
      if (here.length < 3) return; // a legend lists many types; one stray line is not a legend
      here.forEach(function (d) { if (!seen[d.code]) { seen[d.code] = 1; defs.push(d); } });
    });
    if (!defs.length) return defs;
    (pages || []).forEach(function (pg) {
      var s = pageText(pg).s;
      defs.forEach(function (d) {
        if (pg.page === d.legend) return;
        var n = (s.match(codeRe(d.code)) || []).length;
        if (n) { d.count += n; d.pages.push(pg.page); }
      });
    });
    return defs;
  }

  /**
   * Find the finishes printed on the drawings.
   * pages: [{ page, items }] → {
   *   cats: [{ key, label, icon, found: [{ id, kind: 'code'|'word', label, desc, count, pages: [n] }] }],
   *   schedules: [page numbers that look like a finish schedule or legend],
   *   textPages, blankPages: [pages with no readable text (scanned images)]
   * }
   */
  function isOutside(f) { return f.typed && /EXTERIOR|CLADDING|METAL\s+PANEL|PREFINISHED/i.test(f.desc) ? 1 : 0; }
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
            var re = new RegExp('(^|\\|\\s)' + prefix.replace(/ /g, '\\s+') + '\\s?-?\\s?' + m[2] + '(?![0-9A-Z])(.*)$', 'i');
            lns.forEach(function (ln) {
              var lm = ln.match(re); if (!lm) return;
              var desc = trimDesc(lm[2].split(' | ').filter(function (x) { return x.trim() && !/^([A-Z]{1,4}\s?-?\s?\d{1,3}[A-Z]?[\s\/,]*)+$/i.test(x.trim()); }).filter(function (x) { return !/^\s*-+\s*$/.test(x); }).slice(0, 3).join(' · ')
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
    types(pages).forEach(function (d) {
      var cat = cats.find(function (c) { return c.key === d.kind; });
      if (cat.found.some(function (x) { return x.id === d.code; })) return;
      cat.found.push({ id: d.code, kind: 'code', label: d.code, desc: titleCase(d.name), count: d.count, pages: d.pages.length ? d.pages : [d.legend], legend: d.legend, typed: true });
    });
    cats.forEach(function (c) {
      c.found.sort(function (a, b) {
        if (a.kind !== b.kind) return a.kind === 'code' ? -1 : 1;
        // tagged before legend-only; prefinished exterior cladding (rarely painted) after the interior types
        if (a.kind === 'code') return (b.count > 0) - (a.count > 0) || isOutside(a) - isOutside(b) || a.label.localeCompare(b.label, 'en', { numeric: true });
        return b.count - a.count;
      });
    });
    return { cats: cats, schedules: schedules, textPages: textPages, blankPages: blank, rooms: rooms(pages), missing: missingSheets(pages) };
  }

  // ----- Rooms: the tags architects print in each room ("144" / "MEET" / "14.6 m²" / "157 SF") -----
  var AREA_RE = /^\s*(\d{1,3}(?:[ ,]\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(m²|m2|sq\.?\s?m|SM|SF|sq\.?\s?ft\.?|ft²|S\.F\.)\s*$/i;
  var NUM_RE = /^[A-Z]{0,2}-?\d{1,4}[A-Z]?$/i;
  var M2_TO_SF = 10.7639;
  function isMetric(u) { return /m/i.test(u) && !/ft|SF|S\.F/i.test(u); }
  /** An item's position in its own reading frame: along the text and down the page from it. */
  function frame(ref, it) { return { along: it.x * ref.ux + it.y * ref.uy, down: -(it.x * ref.uy - it.y * ref.ux) }; }

  /**
   * Every room tag on the drawings: number, name and the area the architect printed.
   * → [{ key, page, num, name, area (sq ft), shown ("14.6 m²"), metric, pages: [n], boxes: [[4 corners]] }]
   * A room printed on two sheets (overall plan + enlarged plan) is listed once.
   */
  function rooms(pages) {
    var out = [], byKey = {};
    (pages || []).forEach(function (pg) {
      var items = (pg.items || []).filter(function (it) { return it.str && it.str.trim(); }), used = {};
      items.forEach(function (it, ai) {
        var am = it.str.match(AREA_RE);
        if (!am || used[ai]) return;
        var val = parseFloat(am[1].replace(/[ ,]/g, '')), metric = isMetric(am[2]);
        if (!(val > 0)) return;
        var a = frame(it, it), h = it.h || 8, mid = a.along + it.w / 2;
        // the same direction, centred over the area: the name lines, then the room number above them
        var near = items.map(function (o, oi) {
          if (oi === ai || Math.abs(o.ux - it.ux) > 0.05 || Math.abs(o.uy - it.uy) > 0.05) return null;
          var f = frame(it, o), omid = f.along + o.w / 2;
          return { o: o, i: oi, dy: a.down - f.down, dx: Math.abs(omid - mid), w: o.w };
        }).filter(function (n) { return n && n.dx < Math.max(n.w, it.w) / 2 + h; });
        // the other unit printed right under (or over) this area: same tag
        near.forEach(function (n) {
          if (Math.abs(n.dy) < h * 1.8 && AREA_RE.test(n.o.str)) {
            used[n.i] = 1;
            var nm = n.o.str.match(AREA_RE);
            if (!metric && isMetric(nm[2])) { val = parseFloat(nm[1].replace(/[ ,]/g, '')); metric = true; }
          }
        });
        var above = near.filter(function (n) { return n.dy > h * 0.3 && n.dy < h * 6 && !AREA_RE.test(n.o.str); }).sort(function (x, y) { return x.dy - y.dy; });
        var nameParts = [], num = '', top = a.down, last = a.down;
        for (var k = 0; k < above.length; k++) {
          var n = above[k], str = n.o.str.trim(), gap = last - (a.down - n.dy);
          if (gap > Math.max(h, n.o.h || h) * 2.2) break;
          if (NUM_RE.test(str) && /\d/.test(str)) { num = str; top = a.down - n.dy; break; }
          if (!/[A-Za-z]{2}/.test(str)) break;
          nameParts.unshift(str); last = top = a.down - n.dy;
        }
        if (!nameParts.length) return;
        var name = nameParts.filter(function (x, i) { return x.toUpperCase() !== String(nameParts[i - 1] || '').toUpperCase(); }).join(' ').replace(/\s+/g, ' ').trim().toUpperCase();
        var area = metric ? val * M2_TO_SF : val;
        var key = num ? num.toUpperCase() + '|' + name : pg.page + '|' + Math.round(it.x) + '|' + Math.round(it.y);
        if (byKey[key]) { if (byKey[key].pages.indexOf(pg.page) === -1) byKey[key].pages.push(pg.page); return; }
        // a highlight around the whole tag
        var up = top - a.down - h * 1.2, x0 = a.along - h, x1 = a.along + Math.max(it.w, 40) + h, d0 = h * 0.5;
        var ux = it.ux, uy = it.uy, px = -uy, py = ux; // "down the page" in the text's frame
        var pt = function (al, dn) { return [round(ux * al + px * dn), round(uy * al + py * dn)]; };
        var mid0 = a.along + it.w / 2, half = Math.max(it.w, 30) / 2 + h;
        var box = [pt(mid0 - half, a.down + d0), pt(mid0 + half, a.down + d0), pt(mid0 + half, a.down + up), pt(mid0 - half, a.down + up)];
        var r = { key: key, page: pg.page, num: num, name: name, area: Math.round(area * 10) / 10, shown: (metric ? +val.toFixed(1) + ' m²' : Math.round(val) + ' sq ft'), metric: metric, pages: [pg.page], boxes: [box] };
        byKey[key] = r; out.push(r);
      });
    });
    return out;
  }
  /** Rooms grouped by name ("MEET" × 14), biggest total area first. */
  function roomGroups(list) {
    var g = {}, order = [];
    (list || []).forEach(function (r) {
      if (!g[r.name]) { g[r.name] = { name: r.name, rooms: [], area: 0 }; order.push(r.name); }
      g[r.name].rooms.push(r); g[r.name].area += r.area;
    });
    return order.map(function (n) { var x = g[n]; x.rooms.sort(function (a, b) { return String(a.num).localeCompare(String(b.num), 'en', { numeric: true }); }); x.area = Math.round(x.area * 10) / 10; return x; })
      .sort(function (a, b) { return b.area - a.area; });
  }

  // ----- Sheets the notes point to ("REFER TO ROOM FINISH SCHEDULE ON A1081") that aren't in the set -----
  var SHEET_ID = /^[A-Z]{1,2}-?\d{2,4}(?:\.\d{1,2})?$/;
  var REF_RE = /\b(?:SEE|REFER(?:RED)?\s+TO|ON|PER|AS\s+SHOWN\s+ON)\s+(?:(?:THE\s+)?(?:SHEETS?|DRAWINGS?|DWGS?\.?|DWG\.?|DETAILS?)\s*)?([A-Z]{1,2}-?\d{3,4}(?:\.\d{1,2})?(?:\s*(?:,|AND|&)\s*[A-Z]{1,2}-?\d{3,4}(?:\.\d{1,2})?)*)(?![A-Z0-9])/gi;
  var WHY = [[/ROOM\s+FINISH(ES)?\s+SCHEDULE/i, 'room finish schedule'], [/FINISH(ES)?\s+SCHEDULE/i, 'finish schedule'], [/PAINT\s+(SCHEDULE|LEGEND)/i, 'paint schedule'],
    [/FINISH(ES)?\s+(PLANS?|LEGEND|DRAWINGS?)/i, 'finish plan'], [/COLOU?R\s+(SCHEDULE|LEGEND)/i, 'colour schedule'], [/REFLECTED\s+CEILING|\bRCP\b|CEILING\s+PLAN/i, 'ceiling plan'],
    [/INTERIOR\s+ELEVATION/i, 'interior elevations'], [/(WALL|PARTITION)\s+TYPES?/i, 'wall types'], [/DOOR\s+SCHEDULE/i, 'door schedule']];
  function normSheet(s) { return String(s).toUpperCase().replace(/-/g, ''); }
  /** The sheet number of each page: printed biggest (the title block). → { page: 'A221' } */
  function sheetIds(pages) {
    var out = {};
    (pages || []).forEach(function (pg) {
      var best = null;
      (pg.items || []).forEach(function (it) { var t = (it.str || '').trim(); if (SHEET_ID.test(t) && (!best || it.h > best.h)) best = { t: t, h: it.h }; });
      if (best) out[pg.page] = best.t;
    });
    return out;
  }
  /**
   * Sheets the drawings refer to that aren't loaded. Ones about finishes come first.
   * → [{ sheet, why ('room finish schedule' or ''), important, count, pages }]
   */
  function missingSheets(pages) {
    var have = {}, ids = sheetIds(pages), refs = {}, order = [];
    Object.keys(ids).forEach(function (k) { have[normSheet(ids[k])] = 1; });
    (pages || []).forEach(function (pg) {
      var s = pageText(pg).s, m;
      REF_RE.lastIndex = 0;
      while ((m = REF_RE.exec(s))) {
        // the reason is in the few words just before ("…ROOM FINISH SCHEDULE ON A1081"), within the same sentence
        var ctx = s.slice(Math.max(0, m.index - 45), m.index + m[0].length), why = '';
        ctx = ctx.slice(ctx.lastIndexOf('. ') + 1);
        WHY.some(function (w) { if (w[0].test(ctx)) { why = w[1]; return true; } return false; });
        m[1].split(/\s*(?:,|AND|&)\s*/i).forEach(function (one) {
          var id = one.trim().toUpperCase(), n = normSheet(id);
          if (!id || have[n]) return;
          if (!refs[n]) { refs[n] = { sheet: id, why: '', important: false, count: 0, pages: [] }; order.push(n); }
          var r = refs[n];
          r.count++;
          if (why && !r.why) r.why = why;
          if (/finish|paint|colour/.test(why)) r.important = true;
          if (r.pages.indexOf(pg.page) === -1) r.pages.push(pg.page);
        });
      }
    });
    return order.map(function (n) { return refs[n]; }).sort(function (a, b) { return (b.important - a.important) || (!!b.why - !!a.why) || b.count - a.count; });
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
    if (catKey === 'walltype' && /EXTERIOR|CLADDING|METAL\s+PANEL/.test(t)) return 'ext_walls';
    if (/CMU|BLOCK/.test(t)) return 'cmu';
    if (catKey === 'walltype' && /PARTITION|FURRING|SHAFT|GWB|GYPSUM|DRYWALL/.test(t)) return 'walls_eggshell';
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

  var api = { CATS: CATS, scan: scan, search: search, sheetPage: sheetPage, queryRegex: queryRegex, presetFor: presetFor, systemName: systemName, lines: lines, rooms: rooms, roomGroups: roomGroups, types: types, missingSheets: missingSheets, sheetIds: sheetIds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Finishes = api;
})(this);
