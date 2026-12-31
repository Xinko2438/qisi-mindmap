'use strict';
const assert=require('node:assert/strict');
const build=require('../v2/build.cjs');
// Never repair a missing module inside the test. Validate the production build.
module.exports=function editor(library){
 const html=build.render(library);
 const marker='<script id="qisi-style-templates">';
 assert.equal(html.split('id="qisi-level-styles-ui"').length,2);
 assert.ok(html.includes(marker)&&html.includes('id="qisi-level-styles-core"')&&html.includes('id="qisi-style-defaults-core"'));
 assert.ok(html.indexOf('id="qisi-level-styles-ui"')<html.indexOf(marker));
 return html;
};
