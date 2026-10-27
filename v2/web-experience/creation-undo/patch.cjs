'use strict';
/*
 * 正式构建用的创建撤销补丁，契约与其它 web-experience 阶段一致：
 *   patch(html) -> 完整 HTML 字符串，幂等。
 * 行为来源：同目录 creation-undo.js（稳定模块）。
 */
const { patch: apply } = require('./creation-undo.js');

function patch(html) {
  if (typeof html !== 'string') throw Error('patch(html) requires a string.');
  if (html.includes('creationUndo:!!prior&&!prior.map.nodes[id]')) return html; // 已应用
  return apply(html).html;
}

module.exports = { patch, ID: 'qisi-creation-undo' };

