/* Interactive Format Painter (格式刷): single-click brush, double-click continuous lock,
   right-click menu, Ctrl+K palette, and Ctrl+Shift+C / V shortcuts. Zero src/ edits required. */
(function (global) {
  'use strict';

  var TEXT_RUN_FIELDS = ['fontFamily', 'fontSize', 'fontWeight', 'fontItalic', 'fontUnderline', 'textColor'];
  var $ = function (id) { return document.getElementById(id); };

  var api = null;
  var mode = null; // null | 'once' | 'locked'
  var clipboard = null; // { kind: 'node'|'relation', style: {...} }
  var activatedAt = 0;
  var pointerState = null;
  var blankDown = null;
  var hoverNodeId = null;

  function selectedNodeIds() {
    if (!api || api.state.relationId) return [];
    if (api.state.multiSelection && api.state.multiSelection.size > 1) {
      return [...api.state.multiSelection].filter(function (id) { return !!api.map().nodes[id]; });
    }
    if (api.state.selectionVisible && api.map().nodes[api.state.sel]) {
      return [api.state.sel];
    }
    return [];
  }

  function sampleFromSelection() {
    if (!api) return null;
    var m = api.map();
    if (api.state.relationId) {
      var rel = (m.relations || []).find(function (r) { return r.id === api.state.relationId; });
      if (!rel) return null;
      return {
        kind: 'relation',
        sourceId: rel.id,
        style: Object.assign({}, global.ZRelations.style(rel.style))
      };
    }

    var ids = selectedNodeIds();
    var id = ids[0];
    if (!id || !m.nodes[id]) return null;
    var n = m.nodes[id];
    var d = global.ZCore.depthOf(m, id);
    var box = api.state.layout && api.state.layout.byId ? api.state.layout.byId[id] : null;
    var s = global.ZVisual.style(m, n, d, box && box.color);
    var resolvedFill = n.fillColor || (s.shape === 'underline' || s.shape === 'none' ? 'transparent' : '#ffffff');
    var resolvedBorder = n.borderColor || (s.shape === 'none' ? 'transparent' : (d === 0 ? '#d0d0d0' : '#e0e0e0'));
    var resolvedText = n.textColor || '#333333';

    return {
      kind: 'node',
      sourceId: id,
      style: {
        fillColor: resolvedFill,
        borderColor: resolvedBorder,
        textColor: resolvedText,
        shape: n.shape || s.shape,
        fontSize: Number.isFinite(n.fontSize) ? n.fontSize : s.size,
        fontFamily: n.fontFamily || s.family,
        fontWeight: Number.isFinite(n.fontWeight) ? n.fontWeight : s.weight,
        fontItalic: !!n.fontItalic,
        fontUnderline: !!n.fontUnderline
      }
    };
  }

  function applySampleToNode(node, sampleStyle) {
    if (!node || !sampleStyle) return;
    node.fillColor = sampleStyle.fillColor;
    node.borderColor = sampleStyle.borderColor;
    node.textColor = sampleStyle.textColor;
    node.shape = sampleStyle.shape;
    node.fontSize = sampleStyle.fontSize;
    node.fontFamily = sampleStyle.fontFamily;
    node.fontWeight = sampleStyle.fontWeight;
    if (sampleStyle.fontItalic) node.fontItalic = true;
    else delete node.fontItalic;
    if (sampleStyle.fontUnderline) node.fontUnderline = true;
    else delete node.fontUnderline;

    if (node.textRuns && node.textRuns.length) {
      var cleaned = [];
      for (var i = 0; i < node.textRuns.length; i++) {
        var run = node.textRuns[i];
        var nextStyle = Object.assign({}, run.style);
        for (var j = 0; j < TEXT_RUN_FIELDS.length; j++) {
          delete nextStyle[TEXT_RUN_FIELDS[j]];
        }
        if (Object.keys(nextStyle).length) {
          cleaned.push({ start: run.start, end: run.end, style: nextStyle });
        }
      }
      if (cleaned.length) node.textRuns = cleaned;
      else delete node.textRuns;
    }
  }

  function applyToNodes(targetIds, sample) {
    if (!api || !sample || sample.kind !== 'node' || !targetIds.length) return false;
    api.finishEdit();
    return api.commit(function (m) {
      for (var i = 0; i < targetIds.length; i++) {
        if (m.nodes[targetIds[i]]) {
          applySampleToNode(m.nodes[targetIds[i]], sample.style);
        }
      }
    }, '格式刷应用样式');
  }

  function applyToRelation(relId, sample) {
    if (!api || !sample || sample.kind !== 'relation' || !relId) return false;
    api.finishEdit();
    return api.commit(function (m) {
      var r = (m.relations || []).find(function (item) { return item.id === relId; });
      if (r) r.style = global.ZRelations.style(sample.style);
    }, '格式刷应用关系线样式');
  }

  function clearHover() {
    if (!hoverNodeId) return;
    var el = document.querySelector('.map-node.qisi-painter-hover');
    if (el) el.classList.remove('qisi-painter-hover');
    hoverNodeId = null;
  }

  function setHoverNode(id) {
    if (hoverNodeId === id) return;
    clearHover();
    if (!id || !mode || !clipboard || clipboard.kind !== 'node') return;
    var el = document.querySelector('.map-node[data-id="' + CSS.escape(id) + '"]');
    if (el) {
      el.classList.add('qisi-painter-hover');
      hoverNodeId = id;
    }
  }

  function ensureHintElement() {
    var el = $('qisi-painter-hint');
    if (el) return el;
    var area = $('canvas-area');
    if (!area) return null;
    el = document.createElement('div');
    el.id = 'qisi-painter-hint';
    el.className = 'qisi-painter-hint';
    el.setAttribute('role', 'status');
    el.hidden = true;
    area.appendChild(el);
    return el;
  }

  function syncUi() {
    var btn = $('format-painter-btn');
    var canvas = $('canvas');
    var hint = ensureHintElement();
    if (btn) {
      btn.setAttribute('aria-pressed', mode ? 'true' : 'false');
      if (mode) btn.setAttribute('data-painter-mode', mode);
      else btn.removeAttribute('data-painter-mode');
    }
    if (canvas) {
      canvas.classList.toggle('qisi-format-painting', !!mode);
    }
    if (hint) {
      if (!mode) {
        hint.hidden = true;
        hint.textContent = '';
      } else {
        hint.hidden = false;
        hint.textContent = mode === 'locked'
          ? '连续格式刷已锁定：依次点击多个目标涂刷 · Esc 或再点按钮退出'
          : (clipboard && clipboard.kind === 'relation'
            ? '格式刷：点击目标关系线涂刷样式 · Esc 退出'
            : '格式刷：点击目标节点涂刷样式（双击按钮连续刷 · Esc 退出）');
      }
    }
    if (!mode) clearHover();
  }

  function cancel(silent) {
    if (!mode) return false;
    mode = null;
    pointerState = null;
    blankDown = null;
    syncUi();
    if (!silent) api && api.finishEdit();
    return true;
  }

  function activate(requestedMode) {
    if (!api) return false;
    var sample = sampleFromSelection();
    if (!sample) {
      api.toast('请先选中一个要吸取样式的节点或关系线。', true);
      return false;
    }
    clipboard = sample;
    mode = requestedMode === 'locked' ? 'locked' : 'once';
    activatedAt = Date.now();
    syncUi();
    return true;
  }

  function copyStyleCommand() {
    if (!api) return false;
    var sample = sampleFromSelection();
    if (!sample) {
      api.toast('请先选中一个节点或关系线。', true);
      return false;
    }
    clipboard = sample;
    api.toast(sample.kind === 'relation' ? '已复制关系线样式。' : '已复制节点样式。');
    return true;
  }

  function pasteStyleCommand() {
    if (!api) return false;
    if (!clipboard) {
      api.toast('请先复制样式或点击工具栏格式刷。', true);
      return false;
    }
    if (api.state.relationId && clipboard.kind === 'relation') {
      var okRel = applyToRelation(api.state.relationId, clipboard);
      if (okRel) api.toast('已粘贴关系线样式。');
      return okRel;
    }
    var targets = selectedNodeIds();
    if (targets.length && clipboard.kind === 'node') {
      var okNodes = applyToNodes(targets, clipboard);
      if (okNodes) api.toast('已粘贴节点样式。');
      return okNodes;
    }
    api.toast(clipboard.kind === 'relation' ? '请先选中要粘贴样式的关系线。' : '请先选中要粘贴样式的节点。', true);
    return false;
  }

  function paintTarget(hit) {
    if (!mode || !clipboard || !api) return;
    if (clipboard.kind === 'node' && hit.nodeId) {
      applyToNodes([hit.nodeId], clipboard);
      api.select(hit.nodeId);
      if (mode === 'once') {
        cancel(true);
      } else {
        syncUi();
      }
    } else if (clipboard.kind === 'relation' && hit.relId) {
      applyToRelation(hit.relId, clipboard);
      if (mode === 'once') {
        cancel(true);
      } else {
        syncUi();
      }
    }
  }

  function bindCanvasListeners() {
    var canvas = $('canvas');
    if (!canvas) return;

    canvas.addEventListener('pointermove', function (e) {
      if (pointerState) {
        if (Math.hypot(e.clientX - pointerState.x, e.clientY - pointerState.y) > 5) {
          pointerState.moved = true;
        }
      }
      if (!mode || !clipboard || clipboard.kind !== 'node') {
        clearHover();
        return;
      }
      var el = e.target.closest('.map-node');
      if (el && !e.target.closest('[data-fold]')) setHoverNode(el.dataset.id);
      else clearHover();
    }, true);

    canvas.addEventListener('pointerdown', function (e) {
      if (!mode) return;
      if (e.target.closest('[data-fold]')) return;
      var nodeEl = e.target.closest('.map-node');
      var relEl = e.target.closest('[data-relation],[data-rel-id]');
      var nodeId = nodeEl ? nodeEl.dataset.id : '';
      var relId = relEl ? (relEl.dataset.relation || relEl.dataset.relId || '') : '';

      if (e.button === 0 && ((clipboard && clipboard.kind === 'node' && nodeId) || (clipboard && clipboard.kind === 'relation' && relId))) {
        pointerState = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          nodeId: nodeId,
          relId: relId,
          moved: false
        };
        blankDown = null;
        e.stopPropagation();
        e.preventDefault();
        canvas.focus({ preventScroll: true });
        return;
      }

      if (e.button === 0 && !nodeId && !relId) {
        blankDown = { x: e.clientX, y: e.clientY };
      } else {
        blankDown = null;
      }
    }, true);

    canvas.addEventListener('pointerup', function (e) {
      if (!mode || !pointerState) return;
      var ps = pointerState;
      pointerState = null;
      if (e.button !== 0 || ps.moved) return;
      e.stopPropagation();
      e.preventDefault();
      paintTarget(ps);
    }, true);

    canvas.addEventListener('click', function (e) {
      if (!mode) return;
      if (e.target.closest('[data-fold]')) return;
      var nodeEl = e.target.closest('.map-node');
      var relEl = e.target.closest('[data-relation],[data-rel-id]');
      var nodeId = nodeEl ? nodeEl.dataset.id : '';
      var relId = relEl ? (relEl.dataset.relation || relEl.dataset.relId || '') : '';

      if ((clipboard && clipboard.kind === 'node' && nodeId) || (clipboard && clipboard.kind === 'relation' && relId)) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }

      if (!nodeId && !relId && blankDown) {
        var dist = Math.hypot(e.clientX - blankDown.x, e.clientY - blankDown.y);
        blankDown = null;
        if (dist <= 5) {
          e.stopPropagation();
          cancel(true);
        }
      }
    }, true);

    canvas.addEventListener('pointerleave', function () {
      clearHover();
    });
  }

  function bindToolbarAndMenu() {
    var btn = $('format-painter-btn');
    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (!mode) {
          activate(e.detail >= 2 ? 'locked' : 'once');
          return;
        }
        if (mode === 'once' && (e.detail >= 2 || (Date.now() - activatedAt < 380))) {
          mode = 'locked';
          syncUi();
          return;
        }
        cancel(true);
      });

      btn.addEventListener('dblclick', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (!mode) {
          activate('locked');
        } else if (mode === 'once') {
          mode = 'locked';
          syncUi();
        }
      });
    }

    var menu = $('popup-menu');
    if (menu) {
      new MutationObserver(function () {
        if (menu.hidden || menu.querySelector('[data-qisi-painter-menu]')) return;
        var items = [...menu.querySelectorAll('.menu-item')];
        var appearanceItem = items.find(function (b) {
          var span = b.querySelector('span');
          return span && span.textContent === '外观与文字';
        });
        if (!appearanceItem) return;

        function makeItem(labelText, keyText, disabled, onClick) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'menu-item';
          b.dataset.qisiPainterMenu = 'true';
          b.setAttribute('role', 'menuitem');
          b.disabled = !!disabled;
          var s = document.createElement('span');
          s.textContent = labelText;
          b.appendChild(s);
          if (keyText) {
            var k = document.createElement('kbd');
            k.textContent = keyText;
            b.appendChild(k);
          }
          b.onclick = function () {
            menu.hidden = true;
            onClick();
          };
          return b;
        }

        var brushItem = makeItem('格式刷', '单击 / 双击连刷', false, function () { activate('once'); });
        var copyItem = makeItem('复制节点样式', 'Ctrl Shift C', false, copyStyleCommand);
        var pasteItem = makeItem('粘贴节点样式', 'Ctrl Shift V', !clipboard || clipboard.kind !== 'node', pasteStyleCommand);
        appearanceItem.after(brushItem, copyItem, pasteItem);

        var rect = menu.getBoundingClientRect();
        if (rect.bottom > global.innerHeight - 8) {
          menu.style.top = Math.max(8, global.innerHeight - rect.height - 8) + 'px';
        }
      }).observe(menu, { childList: true });
    }
  }

  function enhancePaletteCommands() {
    var input = $('command-input');
    var list = $('command-results');
    if (!input || !list) return;

    var PALETTE_ITEMS = [
      ['格式刷（点选涂刷节点样式）', '单击一次 / 双击连刷', function () { activate('once'); }],
      ['连续格式刷（锁定连刷多节点）', 'Esc 退出', function () { activate('locked'); }],
      ['复制节点样式', 'Ctrl Shift C / Ctrl Alt C', copyStyleCommand],
      ['粘贴节点样式', 'Ctrl Shift V / Ctrl Alt V', pasteStyleCommand]
    ];

    function renderGroup() {
      var prev = list.querySelector('#qisi-painter-commands');
      if (prev) prev.remove();
      var q = input.value.toLowerCase().trim();
      var matched = PALETTE_ITEMS.filter(function (item) {
        return !q || (item[0] + ' ' + item[1]).toLowerCase().includes(q);
      });
      if (!matched.length) return;
      var group = document.createElement('div');
      group.id = 'qisi-painter-commands';
      matched.forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'qisi-command';
        b.dataset.qisiPainterCmd = 'true';
        b.innerHTML = '<strong>' + global.ZCore.esc(item[0]) + '</strong><small>' + global.ZCore.esc(item[1]) + '</small>';
        b.onclick = function () {
          api.closeModal();
          item[2]();
        };
        group.appendChild(b);
      });
      var anchor = list.querySelector('#qisi-extra-commands');
      if (anchor) anchor.after(group);
      else list.prepend(group);
    }

    input.addEventListener('input', renderGroup);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && input.value.trim()) {
        var first = list.querySelector('#qisi-painter-commands button');
        if (first && !list.querySelector('[data-command-index]') && !list.querySelector('#qisi-extra-commands button')) {
          e.preventDefault();
          e.stopImmediatePropagation();
          first.click();
        }
      }
    }, true);
    renderGroup();
  }

  document.addEventListener('keydown', function (e) {
    if (!api || e.isComposing || e.keyCode === 229) return;
    var modal = $('modal');
    if (modal && modal.open) return;

    if (e.key === 'Escape' && mode) {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel(true);
      return;
    }

    var typing = e.target.closest('input,textarea,select,[contenteditable=true]');
    if (typing) return;

    var mod = e.ctrlKey || e.metaKey;
    var key = String(e.key || '').toLowerCase();
    var onStage = e.target === $('canvas') || e.target === document.body || !!e.target.closest('#canvas,#outline');
    if (mod && (e.shiftKey || e.altKey) && (key === 'c' || key === 'v') && onStage) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (key === 'c') copyStyleCommand();
      else pasteStyleCommand();
    }
  }, true);

  function hookFeatures() {
    if (!global.ZFeatures || !global.ZFeatures.create) return;
    var origCreate = global.ZFeatures.create;
    global.ZFeatures.create = function (a) {
      api = a;
      var x = origCreate(a);
      var origPalette = x.palette;
      x.palette = function () {
        origPalette();
        enhancePaletteCommands();
      };
      return x;
    };
  }

  hookFeatures();
  global.addEventListener('load', function () {
    bindCanvasListeners();
    bindToolbarAndMenu();
    syncUi();
  }, { once: true });

  global.QisiFormatPainter = {
    activate: activate,
    cancel: function () { return cancel(true); },
    copy: copyStyleCommand,
    paste: pasteStyleCommand,
    getState: function () {
      return {
        mode: mode,
        hasClipboard: !!clipboard,
        clipboardKind: clipboard ? clipboard.kind : null,
        clipboard: clipboard ? JSON.parse(JSON.stringify(clipboard)) : null
      };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
