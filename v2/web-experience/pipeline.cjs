'use strict';
// Apply the existing web-experience patches in the required order.
const stages=['creation-undo','text-model','text-editor','interaction','container','task-mark','note-markdown','format-painter'];
function patch(html){for(const stage of stages)html=require('./'+stage+'/patch.cjs').patch(html);return html;}
module.exports={patch};
