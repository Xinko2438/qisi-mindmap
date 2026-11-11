/* Container geometry: keeps every painted content band inside the drawn node shape.
   Pure data functions, no DOM. Injected by patch.cjs as <script id="qisi-container-fit">.

   The defect
   ----------
   graphics.js paints the node frame as <rect rx="radius"> where
   radius = min(style.radius, h/2). 'pill' resolves to 999, so the frame is the
   roundest shape the box allows. core.js box() sized the label as a plain
   rectangle, reserving no room for the corner arcs, so the first and last lines
   of a long label paint across the outline (see reference.png).

   The rule
   --------
   A box holds one or more bands. A band is the INK footprint of a painted run -
   the actual glyph box of a text line, or a media block's own layout rect - at a
   given offset in the box. With PAD_H = 15 (exactly what core.js reserves, since
   it wraps at width-30) a band fits when

       band.w / 2 + PAD_H  <=  interiorHalfWidth(R, w, h, y)   at the band's top
                                                                and bottom edge

   The outline is a rounded rectangle with rx = ry = radius. radius is either the
   shape's natural radius (drawnRadius, clamped against BOTH w/2 and h/2 exactly
   as SVG does) or an explicit override. patch.cjs emits both rx and ry from that
   one value, so the calculation and the rendered frame always agree.

   The general reconcile primitive can grow either dimension. The application
   uses fitBox with content-driven height: do not grow a frame vertically just
   to preserve circular caps. Free width may grow; fixed width caps the radius.

   Resolution order in the general geometry primitive:

   1. Grow the height - cheap for a capsule and it keeps the wrap intact.
   2. Grow the width (only when the user has not pinned it) if that is smaller.
   3. Only if the box still cannot hold the band within the budget is the corner
      radius capped to the largest value that fits (capped = true). A shape never
      silently becomes a rectangle unless the band spans the full height, where
      no rounding is geometrically possible.

   Text is never clipped, never re-wrapped to a degenerate column, and the font
   size is never reduced.
*/
(function (global) {
'use strict';

var PAD_H = 15;          // core.js wraps at (nodeWidth || contentMax) - 30
var EDGE_CLEARANCE = 4;  // extra clearance at arcs; the label already has 15px side insets
var GROW_BUDGET = 2.5;   // auto width: relative growth allowed before capping
var PINNED_BUDGET = 4.0; // pinned width: height growth allowed before capping
var EPS = 1e-9;
var FLAT_SHAPES = { square: 1, none: 1, underline: 1 };

/* The natural radius of the shape for a box of w x h, matching what SVG paints.
   rx is clamped to w/2 and ry to h/2; using one value for both removes the
   ambiguity of setting only rx, where the painted ry silently follows the
   clamped rx (notably when w < h). */
function drawnRadius(shape, baseRadius, w, h) {
  if (FLAT_SHAPES[shape]) return 0;
  if (shape === 'pill') return Math.max(0, Math.min(w, h) / 2);
  var r = Number.isFinite(baseRadius) ? baseRadius : 0;
  return Math.max(0, Math.min(r, w / 2, h / 2));
}

/* Explicit override wins; otherwise the shape's natural radius. */
function resolveRadius(shape, baseRadius, w, h, override) {
  if (Number.isFinite(override)) return Math.max(0, Math.min(override, w / 2, h / 2));
  return drawnRadius(shape, baseRadius, w, h);
}

/* Half width of the shape interior at vertical offset y from the box centre.
   -Infinity outside the box. */
function interiorHalfWidth(R, w, h, y) {
  var H2 = h / 2;
  if (!(Math.abs(y) <= H2 + EPS)) return -Infinity;
  if (!R) return w / 2;
  var flat = H2 - R;
  var dy = Math.abs(y);
  if (dy <= flat) return w / 2;
  var k = dy - flat;
  if (k > R) return -Infinity;
  return (w / 2 - R) + Math.sqrt(Math.max(0, R * R - k * k));
}

/* Horizontal shortfall for one band whose top sits at `top` in the box.
   0 = the band sits inside the outline with its padding. */
function bandDeficit(R, w, h, band, top, padH) {
  var need = band.w / 2 + padH;
  var worst = 0;
  var edges = [top, top + band.h];
  for (var i = 0; i < edges.length; i++) {
    var half = interiorHalfWidth(R, w, h, edges[i] - h / 2);
    var d = Number.isFinite(half) ? need - half : need + 1;
    if (d > worst) worst = d;
  }
  return worst;
}

/* Worst shortfall over every band, with the stack centred in the box. */
function deficitAt(spec, w, h) {
  if (FLAT_SHAPES[spec.shape]) return 0;
  var padH = spec.padH === undefined ? PAD_H : spec.padH;
  var stackH = spec.stackH;
  if (stackH > h + EPS) return Infinity;
  var R = resolveRadius(spec.shape, spec.baseRadius, w, h, spec.radius);
  var top0 = spec.anchorTop ? 0 : (h - stackH) / 2;
  var worst = 0;
  for (var i = 0; i < spec.bands.length; i++) {
    var b = spec.bands[i];
    var d = bandDeficit(R, w, h, b, top0 + b.top, padH);
    if (d > worst) worst = d;
  }
  return worst;
}

/* Smallest x >= lo with pred(x) true, for monotone pred. */
function solve(pred, lo) {
  if (pred(lo)) return lo;
  var hi = Math.max(lo, 1) * 1.5 + 16;
  for (var i = 0; i < 60 && !pred(hi); i++) hi = hi * 1.5 + 16;
  if (!pred(hi)) return Infinity;
  var low = lo;
  for (var j = 0; j < 60; j++) {
    var mid = (low + hi) / 2;
    if (pred(mid)) hi = mid; else low = mid;
  }
  return hi;
}

/* Bands from a wrapped label. lineH may be a number or a per-line array
   (mixed textRuns give different sizes per line). */
function textBands(lines, lineH, measure, widths) {
  var bands = [], top = 0;
  for (var i = 0; i < lines.length; i++) {
    var h = Array.isArray(lineH) ? lineH[i] : lineH;
    var w = widths ? widths[i] : measure(lines[i]);
    bands.push({ w: w, h: h, top: top });
    top += h;
  }
  return bands;
}

/* Build the band list for one node from the real painted content.
   spec = { shape, baseRadius, lines, stack, weight, size, lineH, measure,
            inlineTitle, titleHeight, content } */
function buildBands(spec) {
  var bands = [];
  var m = spec.measure;
  if (spec.inlineTitle && spec.inlineTitle.lines) {
    /* Inline / rich title: use each real line's own box, already measured per
       run font. ZInline.layout returns lines with x/y/w/h in title space. */
    for (var i = 0; i < spec.inlineTitle.lines.length; i++) {
      var l = spec.inlineTitle.lines[i];
      bands.push({ w: l.w, h: l.h, top: l.y });
    }
  } else {
    /* Plain title: each wrapped line measured with its real font. */
    var lh = spec.lineH;
    var lines = spec.lines || [];
    var widthOf = spec.widthOf || function (s) { return m(s, spec.size, spec.stack, spec.weight); };
    var blockH = lines.length * lh;
    var top0 = Math.max(0, ((spec.titleHeight || blockH) - blockH) / 2);
    for (var j = 0; j < lines.length; j++) {
      bands.push({ w: widthOf(lines[j]), h: lh, top: top0 + j * lh });
    }
  }
  if (spec.content) {
    /* Media / table block: its own layout rect, as content-core placed it. */
    var c = spec.content;
    for (var k = 0; k < (c.images || []).length; k++) {
      var im = c.images[k];
      bands.push({ w: im.w, h: im.h, top: im.y });
    }
    if (c.table) bands.push({ w: c.table.w, h: c.table.h, top: c.table.y });
  }
  return bands;
}

/* Reconcile one box against its drawn shape. Pure; returns the resolved box. */
function reconcile(spec) {
  var shape = spec.shape || 'rounded';
  var bands = spec.bands && spec.bands.length ? spec.bands : [{ w: 0, h: 0, top: 0 }];
  var stackH = spec.stackH === undefined
    ? bands.reduce(function (m, b) { return Math.max(m, b.top + b.h); }, 0)
    : spec.stackH;
  var w0 = Math.max(spec.w || 0, spec.minW || 0);
  var h0 = Math.max(spec.h || 0, spec.minH || 0, stackH);
  var out = { w: w0, h: h0, radius: 0, capped: false, grow: 'none', deficit: 0 };
  if (FLAT_SHAPES[shape]) { out.radius = 0; return out; }

  var core = { shape: shape, baseRadius: spec.baseRadius, padH: spec.padH,
    bands: bands, stackH: stackH, anchorTop: !!spec.anchorTop };

  if (deficitAt(core, w0, h0) <= EPS) {
    out.radius = drawnRadius(shape, spec.baseRadius, w0, h0);
    return out;
  }

  var pinned = Number.isFinite(spec.nodeWidth) && spec.nodeWidth > 0;
  var budget = spec.growBudget || (pinned ? (spec.pinnedBudget || PINNED_BUDGET) : GROW_BUDGET);
  var inner = { shape: shape, baseRadius: spec.baseRadius, padH: spec.padH,
    bands: bands, stackH: stackH, anchorTop: !!spec.anchorTop };
  if (pinned) {
    /* A pinned width fixes the capsule cap at w/2. Growing the height keeps the
       radius constant at w/2 once h >= w, so raising h is what buys straight
       section for the bands. Try that first; it preserves both the width and the
       shape. Only if the box would have to grow beyond the budget is the radius
       capped, and even then the returned box must genuinely contain the bands. */
    var wP0 = spec.nodeWidth;
    var allowH = spec.allowGrowH !== false;
    var hNeed0 = allowH ? solve(function (h) { return deficitAt(inner, wP0, h) <= EPS; }, h0) : Infinity;
    var limit = h0 * budget;
    if (Number.isFinite(hNeed0)) {
      var hPick = Math.min(hNeed0, limit);
      if (hPick < limit || deficitAt(inner, wP0, hPick) <= EPS) {
        if (deficitAt(inner, wP0, hPick) <= EPS) {
          out.w = wP0; out.h = hPick; out.grow = hPick > h0 + EPS ? 'h' : 'none';
          out.radius = drawnRadius(shape, spec.baseRadius, out.w, out.h);
          return out;
        }
      }
    }
    var hTry = allowH ? (Number.isFinite(hNeed0) ? Math.min(hNeed0, limit) : limit) : h0;
    if (hTry < h0) hTry = h0;
    /* Reduce the corner radius until the bands clear the outline in this box. */
    var zero = { shape: shape, baseRadius: spec.baseRadius, radius: 0, padH: spec.padH,
      bands: bands, stackH: stackH, anchorTop: !!spec.anchorTop };
    if (deficitAt(zero, wP0, hTry) > EPS) {
      out.w = wP0; out.h = hTry; out.capped = true; out.radius = 0;
      out.deficit = deficitAt(zero, wP0, hTry);
      return out;
    }
    var loP = 0, hiP = drawnRadius(shape, spec.baseRadius, wP0, hTry);
    var probeP = { shape: shape, baseRadius: spec.baseRadius, radius: hiP, padH: spec.padH,
      bands: bands, stackH: stackH, anchorTop: !!spec.anchorTop };
    for (var qp = 0; qp < 60; qp++) {
      var midP = (loP + hiP) / 2;
      probeP.radius = midP;
      if (deficitAt(probeP, wP0, hTry) <= EPS) loP = midP; else hiP = midP;
    }
    out.w = wP0; out.h = hTry; out.capped = true; out.radius = loP;
    out.deficit = deficitAt(zero, wP0, hTry);
    return out;
  }
  var wP = pinned ? spec.nodeWidth : w0;
  var budget = spec.growBudget || (pinned ? (spec.pinnedBudget || PINNED_BUDGET) : GROW_BUDGET);

  var hNeed = spec.allowGrowH === false ? Infinity
    : solve(function (h) { return deficitAt(core, wP, h) <= EPS; }, h0);
  var wNeed = (!pinned && spec.allowGrowW !== false)
    ? solve(function (w) { return deficitAt(core, w, h0) <= EPS; }, w0)
    : Infinity;

  var gh = Number.isFinite(hNeed) ? hNeed / Math.max(1, h0) : Infinity;
  var gw = Number.isFinite(wNeed) ? wNeed / Math.max(1, w0) : Infinity;

  if (pinned) {
    if (gh <= budget) {
      out.w = wP; out.h = hNeed; out.grow = 'h';
      out.radius = drawnRadius(shape, spec.baseRadius, out.w, out.h);
      return out;
    }
  } else if (Math.min(gh, gw) <= budget) {
    if (gw <= gh) { out.w = wNeed; out.h = h0; out.grow = 'w'; }
    else { out.w = w0; out.h = hNeed; out.grow = 'h'; }
    out.radius = drawnRadius(shape, spec.baseRadius, out.w, out.h);
    out.deficit = deficitAt(core, out.w, out.h);
    if (out.deficit <= EPS) return out;
  }

  /* Last resort: keep the box and round the corners only as far as the content
     allows. Never silently a rectangle unless the bands span the full height. */
  var lo = 0, hi = drawnRadius(shape, spec.baseRadius, wP, h0);
  var probe = { shape: shape, baseRadius: spec.baseRadius, padH: spec.padH,
    bands: bands, stackH: stackH, anchorTop: !!spec.anchorTop };
  if (deficitAt({ shape: shape, baseRadius: spec.baseRadius, radius: 0, padH: spec.padH,
    bands: bands, stackH: stackH, anchorTop: !!spec.anchorTop }, wP, h0) > EPS) {
    out.w = wP; out.h = h0; out.capped = true; out.radius = 0;
    out.deficit = deficitAt(core, wP, h0);
    return out;
  }
  for (var q = 0; q < 60; q++) {
    var mid = (lo + hi) / 2;
    probe.baseRadius = spec.baseRadius; probe.radius = mid;
    if (deficitAt(probe, wP, h0) <= EPS) lo = mid; else hi = mid;
  }
  out.w = wP; out.h = h0; out.capped = true; out.radius = lo;
  out.deficit = deficitAt(core, wP, h0);
  return out;
}

/* Box-level entry used by core.js box() and graphics.js.
   opts = { shape, baseRadius, nodeWidth, w, h, bands, stackH, padH, anchorTop,
            policy, keepRoundness, allowGrowW, allowGrowH }

   Returns null when nothing needs to change - the common case - so untouched
   nodes keep byte-identical output. Otherwise
   { w, h, radius, capped, grow, deficit, dx, dy } where dx / dy are the extra
   offsets a media block needs to stay centred in the grown box. */
function contentWidthForShape(shape, width) {
  if (!Number.isFinite(width) || width <= 0) return width;
  return (shape === 'ellipse' || shape === 'diamond' || shape === 'hexagon')
    ? Math.max(1, width / 2 - 4) : width;
}
function fitBox(opts) {
  var shape = opts.shape || 'rounded';
  if (FLAT_SHAPES[shape]) return null;
  var padH = opts.padH === undefined ? PAD_H : opts.padH;
  var bands = opts.bands && opts.bands.length ? opts.bands : [{ w: 0, h: 0, top: 0 }];
  var stackH = opts.stackH === undefined
    ? bands.reduce(function (m, b) { return Math.max(m, b.top + b.h); }, 0)
    : opts.stackH;
  var w0 = Math.max(opts.w || 0, opts.minW || 0);
  var h0 = Math.max(opts.h || 0, opts.minH || 0, stackH);
  // Fit the actual text and media bands into the geometric silhouette rather
  // than doubling the whole box. User-pinned outer widths remain fixed unless
  // attached media cannot fit within them; fonts are never shrunk.
  if (shape === 'ellipse' || shape === 'diamond' || shape === 'hexagon') {
    var maxNeed = 0;
    for (var j = 0; j < bands.length; j++) maxNeed = Math.max(maxNeed, bands[j].w + 2 * (padH + EDGE_CLEARANCE));
    var pinned = Number.isFinite(opts.nodeWidth) && opts.nodeWidth > 0;
    var mediaNeedsRoom = opts.policy === 'shape' && (!pinned || w0 > contentWidthForShape(shape, opts.nodeWidth));
    var ratio = mediaNeedsRoom ? 0.5 : (pinned ? 0.8 : 0.6);
    var outerW = Math.max(pinned ? opts.nodeWidth : w0, w0, maxNeed / ratio, 1);
    var outerH = h0;
    var top0 = (h0 - stackH) / 2;
    for (var k = 0; k < bands.length; k++) {
      var band = bands[k];
      var x = Math.min(0.999, (band.w + 2 * (padH + EDGE_CLEARANCE)) / outerW);
      var y = 2 * Math.max(Math.abs(top0 + band.top - h0 / 2), Math.abs(top0 + band.top + band.h - h0 / 2)) + 2 * EDGE_CLEARANCE;
      var availableY = shape === 'ellipse' ? Math.sqrt(Math.max(0, 1 - x * x)) : shape === 'diamond' ? 1 - x : Math.min(1, 2 * (1 - x));
      outerH = Math.max(outerH, y / Math.max(0.001, availableY));
    }
    return { w: outerW, h: outerH, radius: 0, capped: false,
      grow: outerW > w0 || outerH > h0 ? 'both' : 'none', deficit: 0,
      dx: (outerW - w0) / 2, dy: (outerH - h0) / 2 };
  }
  var spec = { shape: shape, baseRadius: opts.baseRadius, padH: padH,
    bands: bands, stackH: stackH, anchorTop: !!opts.anchorTop };
  if (deficitAt(spec, w0, h0) <= EPS) return null;

  var base = { shape: shape, baseRadius: opts.baseRadius, padH: padH,
    bands: bands, stackH: stackH, w: w0, h: h0, minW: w0, minH: h0,
    nodeWidth: opts.nodeWidth, growBudget: opts.growBudget,
    pinnedBudget: opts.pinnedBudget };
  var out;
  // Growing content already increases h0 in the text/media layout. A corner
  // fit must not multiply that height into empty space. Opt-in is reserved for
  // callers that explicitly need a geometric enclosure, not editor nodes.
  var allowGrowH = opts.allowGrowH === true;
  if (opts.policy === 'shape') {
    var natural = drawnRadius(shape, opts.baseRadius, w0, h0);
    var floor = natural * (opts.keepRoundness === undefined ? 0.4 : opts.keepRoundness);
    var capOnly = reconcile(Object.assign({}, base, { allowGrowW: false, allowGrowH: false }));
    if (capOnly.radius >= floor) {
      out = capOnly;
    } else {
      var grown = reconcile(Object.assign({}, base, { allowGrowW: opts.allowGrowW, allowGrowH: allowGrowH }));
      out = (grown && grown.grow !== 'none' && grown.deficit <= EPS) ? grown : capOnly;
    }
  } else {
    out = reconcile(Object.assign({}, base, { allowGrowW: opts.allowGrowW, allowGrowH: allowGrowH }));
  }
  return { w: out.w, h: out.h, radius: out.radius, capped: out.capped, grow: out.grow,
    deficit: out.deficit, dx: (out.w - w0) / 2, dy: (out.h - h0) / 2 };
}

var api = { PAD_H: PAD_H, EDGE_CLEARANCE: EDGE_CLEARANCE, GROW_BUDGET: GROW_BUDGET, PINNED_BUDGET: PINNED_BUDGET,
  FLAT_SHAPES: FLAT_SHAPES, drawnRadius: drawnRadius, resolveRadius: resolveRadius,
  interiorHalfWidth: interiorHalfWidth, bandDeficit: bandDeficit, deficitAt: deficitAt,
  solve: solve, textBands: textBands, buildBands: buildBands, reconcile: reconcile,
  contentWidthForShape: contentWidthForShape, fitBox: fitBox };
api.install = function (C, V) {
  if (api.__installed) return false;
  api.__installed = true;
  if (C) C.containerFit = api;
  if (V) V.containerFit = api;
  global.ZContainerFit = api;
  return true;
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.ZContainerFit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
