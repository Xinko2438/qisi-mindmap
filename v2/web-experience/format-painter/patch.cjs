'use strict';
/* Interactive Format Painter stage for 栖思.html.
   All patches target the compiled HTML via unique anchors and are idempotent. */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const HERE = __dirname;
const MODULE_ID = 'qisi-format-painter';
const STYLE_ID = 'qisi-format-painter-css';
const BRUSH_SYMBOL = '<symbol id="i-brush" viewBox="0 0 24 24"><path d="m18.5 3.5 2 2L12 14l-2-2 8.5-8.5ZM9.2 12.8l2 2c-.6 1.8-1.6 3.7-4.7 4.4.5-1.3.4-2.4-.2-3.1-.7-.6-1.8-.7-3.1-.2.7-3.1 2.6-4.1 4.4-4.7l1.6 1.6Z"/></symbol>';
const TOPBAR_BUTTON = '<button id="format-painter-btn" class="icon-button qisi-format-painter-btn" type="button" title="格式刷：单击刷一次，双击连续刷 · Ctrl Shift C" aria-label="格式刷" aria-pressed="false"><svg class="icon" aria-hidden="true"><use href="#i-brush"/></svg></button>';

const read = file => fs.readFileSync(path.join(HERE, file), 'utf8');
const escapeScript = s => s.replace(/<\/script/gi, '<\\/script');
const escapeStyle = s => s.replace(/<\/style/gi, '<\\/style');

function verifyScripts(html) {
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const body = m[2];
    if (/type\s*=\s*["']application\/(json|ld\+json)["']/i.test(attrs)) continue;
    if (/\ssrc\s*=/i.test(attrs)) continue;
    new vm.Script(body, { filename: 'inline-script' + (attrs ? ' ' + attrs.trim() : '') });
  }
}

function patchWithDetails(input) {
  assert.equal(typeof input, 'string', 'patch expects HTML string');
  if (input.includes('id="' + MODULE_ID + '"')) {
    verifyScripts(input);
    return { html: input, edits: 0, alreadyApplied: true };
  }

  let html = input;
  const edits = [];

  function replaceUnique(label, anchor, next) {
    const count = html.split(anchor).length - 1;
    assert.equal(count, 1, 'Expected exactly one anchor for ' + label + ', found ' + count);
    html = html.replace(anchor, () => next);
    edits.push(label);
  }

  const css = escapeStyle(read('format-painter.css'));
  const runtime = escapeScript(read('format-painter.js'));

  // 1. Inject format painter stylesheet right before </head>\n<body class="qisi-v2">.
  replaceUnique(
    'inject format-painter styles',
    '</head>\n<body class="qisi-v2">',
    '<style id="' + STYLE_ID + '">' + css + '</style>\n</head>\n<body class="qisi-v2">'
  );

  // 2. Register brush SVG icon symbol after i-redo.
  const SYMBOL_ANCHOR = '<symbol id="i-redo" viewBox="0 0 24 24"><path d="m16 4 5 5-5 5M21 9H11a7 7 0 0 0 0 14" transform="translate(-1,-2)"/></symbol>';
  replaceUnique(
    'inject i-brush svg symbol',
    SYMBOL_ANCHOR,
    SYMBOL_ANCHOR + BRUSH_SYMBOL
  );

  // 3. Add #format-painter-btn right next to Undo/Redo in the topbar.
  const REDO_BTN_ANCHOR = '<button id="redo-btn" class="icon-button" data-action="redo" title="重做 · Ctrl Shift Z" aria-label="重做"><svg class="icon" aria-hidden="true"><use href="#i-redo"/></svg></button></div>';
  replaceUnique(
    'add format-painter button to qisi-top-tools',
    REDO_BTN_ANCHOR,
    '<button id="redo-btn" class="icon-button" data-action="redo" title="重做 · Ctrl Shift Z" aria-label="重做"><svg class="icon" aria-hidden="true"><use href="#i-redo"/></svg></button>' + TOPBAR_BUTTON + '</div>'
  );

  // 4. Inject format-painter runtime right before qisi-editor-tools-ui (capture-phase shortcuts & portable export).
  const RUNTIME_ANCHOR = '<script id="qisi-editor-tools-ui">';
  replaceUnique(
    'inject format-painter runtime',
    RUNTIME_ANCHOR,
    '<script id="' + MODULE_ID + '">' + runtime + '</script>\n' + RUNTIME_ANCHOR
  );

  verifyScripts(html);
  assert.ok(!/<script[^>]+src=/i.test(html), 'Output HTML must stay single-file offline');

  return { html, edits: edits.length, alreadyApplied: false };
}

function patch(html) {
  return patchWithDetails(html).html;
}

module.exports = { patch, patchWithDetails, MODULE_ID, STYLE_ID };
