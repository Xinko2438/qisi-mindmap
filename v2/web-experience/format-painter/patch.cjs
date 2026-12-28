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

  // 2. Inject format-painter runtime right before qisi-editor-tools-ui (capture-phase shortcuts & portable export).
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
