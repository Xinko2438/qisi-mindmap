/* Symmetrical AffectUI top-corner checkboxes (todo / done / star) and trimmed
   branch-stem fold controls. Pure layout and SVG helpers, zero DOM assumptions. */
(function (global) {
  'use strict';

  var BOX_SIZE = 12;
  var MARK_PAD = 18; // Symmetric +9px left/right breathing room (keeps text 100% centered, zero wrap squeeze)

  var TASK_PALETTES = {
    done: { fillColor: '#F2FAF5', borderColor: '#B7D9C2', textColor: '#1F462F' },
    todo: { fillColor: '#FFFFFF', borderColor: '#C2CEC4', textColor: '#233027' },
    star: { fillColor: '#FFFBEB', borderColor: '#DFC063', textColor: '#3D310E' }
  };
  var NEUTRAL_OR_TASK_FILLS = {
    '': true, '#ffffff': true, '#fcfcfc': true, '#f8f8f8': true, '#fffffe': true,
    '#fbfcfa': true, '#f7f9f4': true, '#eff4fb': true, '#f3f5f7': true,
    '#f2faf5': true, '#eef5ef': true, '#fffbeb': true, '#fff6dc': true
  };
  var TASK_ONLY_FILLS = { '#f2faf5': true, '#eef5ef': true, '#fffbeb': true, '#fff6dc': true, '#f3f5f7': true };
  var TASK_BORDERS = { '#c2cec4': true, '#b7d9c2': true, '#dfc063': true, '#d5dce2': true };

  function canSyncTaskPalette(node) {
    if (!node) return false;
    var fill = String(node.fillColor || '').toLowerCase();
    return !!NEUTRAL_OR_TASK_FILLS[fill];
  }

  function applyMarkToNode(node, nextMark) {
    if (!node) return;
    var mark = (nextMark === 'todo' || nextMark === 'done' || nextMark === 'star') ? nextMark : '';
    var hadCustomFill = !canSyncTaskPalette(node);
    var prevFill = String(node.fillColor || '').toLowerCase();
    var prevBorder = String(node.borderColor || '').toLowerCase();
    if (mark) node.mark = mark;
    else delete node.mark;

    if (hadCustomFill) return;

    if (mark && TASK_PALETTES[mark]) {
      var palette = TASK_PALETTES[mark];
      node.fillColor = palette.fillColor;
      node.borderColor = palette.borderColor;
      node.textColor = palette.textColor;
    } else if (!mark) {
      if (TASK_ONLY_FILLS[prevFill] || (prevFill === '#ffffff' && TASK_BORDERS[prevBorder])) {
        delete node.fillColor;
        delete node.borderColor;
        delete node.textColor;
      }
    }
  }

  function isLeftSide(box, map) {
    if (box && box.d !== 0) {
      return box.side === 'left';
    }
    var mode = (map && map.appearance && map.appearance.layoutMode) || (map && map.layout) || 'right';
    return mode === 'left' || mode === 'directory-left' || mode === 'fishbone-left';
  }

  function cornerPlacement(box, left) {
    var titleH = box.content ? box.content.titleHeight : box.h;
    if (['ellipse', 'hexagon', 'diamond'].includes(box.shape)) {
      const inset = box.shape === 'diamond' ? 0.25 : 0.14;
      return { x: (left ? inset : 1-inset)*box.w - BOX_SIZE/2, y: box.h * (box.shape === 'diamond' ? 0.25 : 0.19) - BOX_SIZE/2 };
    }
    if (box.shape === 'pill') {
      var px = left ? 10 : Number((box.w - 10 - BOX_SIZE).toFixed(2));
      var py = Number(((titleH - BOX_SIZE) / 2).toFixed(2));
      return { x: px, y: py };
    }
    return {
      x: left ? 5 : Number((box.w - 5 - BOX_SIZE).toFixed(2)),
      y: 5
    };
  }

  function iconBody(kind, inlineStyle) {
    if (kind === 'todo') {
      return '<rect class="task-badge-box" x="0.6" y="0.6" width="10.8" height="10.8" rx="3.2" ry="3.2"' +
        (inlineStyle
          ? ' style="fill:#ffffff;stroke:#BFC5C2;stroke-width:1.1"'
          : ' fill="#ffffff" stroke="#BFC5C2" stroke-width="1.1"') + '/>';
    }
    if (kind === 'done') {
      return '<rect class="task-badge-box" x="0" y="0" width="12" height="12" rx="3.5" ry="3.5"' +
        (inlineStyle
          ? ' style="fill:#1F7A4D;stroke:none"'
          : ' fill="#1F7A4D"') + '/>' +
        '<path class="task-badge-glyph" d="M3.2 6.2L5.2 8.2L8.9 4.1"' +
        (inlineStyle
          ? ' style="fill:none;stroke:#ffffff;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round"'
          : ' fill="none" stroke="#ffffff" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"') + '/>';
    }
    if (kind === 'star') {
      return '<g transform="scale(0.5)">' +
        '<path class="task-badge-glyph" d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z"' +
        (inlineStyle
          ? ' style="fill:#D97706;stroke:#C26604;stroke-width:1.2;stroke-linejoin:round"'
          : ' fill="#D97706" stroke="#C26604" stroke-width="1.2" stroke-linejoin="round"') + '/>' +
        '</g>';
    }
    return '';
  }

  function nodeBadge(node, box, controls, esc, map) {
    if (!node || !node.mark) return '';
    var body = iconBody(node.mark, false);
    if (!body) return '';
    var left = isLeftSide(box, map);
    var pos = cornerPlacement(box, left);
    var label = node.mark === 'todo' ? '标记为完成' : node.mark === 'done' ? '标记为待办' : '重点节点';
    var attrs = controls
      ? ' data-task-toggle="' + esc(node.id) + '" role="button" aria-label="' + label + '"'
      : '';
    var tip = controls ? '<title>' + label + '</title>' : '';
    var hit = controls
      ? '<rect class="task-badge-hit" x="-3" y="-3" width="18" height="18" rx="4" fill="transparent"/>'
      : '';
    return '<g class="task-badge" data-mark-kind="' + esc(node.mark) + '" data-mark-side="' + (left ? 'left' : 'right') +
      '" transform="translate(' + pos.x + ',' + pos.y + ')"' + attrs + '>' +
      tip + hit + body + '</g>';
  }

  function foldButton(node, box, controls, esc, map, visual) {
    if (!controls || !node || !node.children || !node.children.length || box.d === 0) return '';
    var collapsed = !!node.collapsed;
    var left = box.side === 'left';
    var count = node.children.length;
    var fy = Number((box.h / 2).toFixed(2));
    var appLine = (visual && map && typeof visual.normalizeAppearance === 'function')
      ? visual.normalizeAppearance(map.appearance).lineColor
      : '';
    var strokeColor = appLine || box.color || '#95a09a';
    var styleAttr = ' style="--qisi-fold-stroke:' + esc(strokeColor) + '"';
    if (!collapsed) {
      var fx = left ? -5.5 : Number((box.w + 5.5).toFixed(2));
      return '<g class="fold" data-fold="' + esc(box.id) + '" data-collapsed="0" transform="translate(' + fx + ',' + fy +
        ')"' + styleAttr + ' role="button" aria-label="收起子节点">' +
        '<circle class="fold-hit" r="7.5" fill="transparent" stroke="none"/>' +
        '<rect class="fold-pill" x="-4.5" y="-4.5" width="9" height="9" rx="4.5" ry="4.5"/>' +
        '<path class="fold-minus" d="M-2,0 H2" fill="none" stroke-linecap="round"/>' +
        '</g>';
    }
    var pillW = count >= 10 ? 16 : 12;
    var halfW = pillW / 2;
    var fxCollapsed = left ? Number((-(halfW + 1.5)).toFixed(2)) : Number((box.w + halfW + 1.5).toFixed(2));
    return '<g class="fold" data-fold="' + esc(box.id) + '" data-collapsed="1" transform="translate(' + fxCollapsed + ',' + fy +
      ')"' + styleAttr + ' role="button" aria-label="展开子节点">' +
      '<circle class="fold-hit" r="8.5" fill="transparent" stroke="none"/>' +
      '<rect class="fold-pill" x="' + (-halfW) + '" y="-6" width="' + pillW + '" height="12" rx="6" ry="6"/>' +
      '<text class="fold-count" text-anchor="middle" y="2.6">' + count + '</text>' +
      '</g>';
  }

  function pickerSample(value) {
    if (!value) {
      return '<svg viewBox="0 0 72 32" aria-hidden="true">' +
        '<rect x="12" y="5" width="48" height="22" rx="5" ry="5" style="fill:none;stroke:#c4cac6;stroke-width:1.15;stroke-dasharray:3 2.5"/>' +
        '</svg>';
    }
    var badge = iconBody(value, true);
    return '<svg viewBox="0 0 72 32" aria-hidden="true">' +
      '<rect x="12" y="5" width="48" height="22" rx="5" ry="5" style="fill:#ffffff;stroke:#d8dcd8;stroke-width:1.1"/>' +
      '<g transform="translate(46,7.5) scale(0.84)">' + badge + '</g>' +
      '</svg>';
  }

  var api = {
    BOX_SIZE: BOX_SIZE,
    MARK_PAD: MARK_PAD,
    TASK_PALETTES: TASK_PALETTES,
    canSyncTaskPalette: canSyncTaskPalette,
    applyMarkToNode: applyMarkToNode,
    isLeftSide: isLeftSide,
    cornerPlacement: cornerPlacement,
    iconBody: iconBody,
    nodeBadge: nodeBadge,
    foldButton: foldButton,
    pickerSample: pickerSample
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.QisiTaskMark = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
