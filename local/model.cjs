'use strict';
const Core = require('../src/core.js');
const Content = require('../src/content-core.js');
const Inline = require('../src/inline-core.js');
const Visual = require('../src/visual-core.js');
const Graphics = require('../src/graphics.js');
const Relations = require('../src/relations-core.js');
const EditorTools = require('../v2/editor-tools-core.js');
const Media = require('../v2/media-core.js');
const RichText = require('../v2/web-experience/text-model/rich-text-core.js');

// The headless validator needs the same extension registry and order as the
// bundled editor. Otherwise valid styled maps fail before the first render.
EditorTools.install(Core,Visual,Graphics,Relations);
Media.install(Core,Content,Inline);
RichText.install({ZCore:Core,ZInline:Inline,ZGraphics:Graphics,ZVisual:Visual});

module.exports = {Core, Content};
