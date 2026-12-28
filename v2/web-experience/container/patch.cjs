'use strict';
/* Container-fit patch: composes after text-model -> text-editor -> interaction.

   patch(html)        -> the new HTML string (shared contract with the sibling
                         patches; idempotent, the input is never modified)
   patchWithDetails() -> { html, edits, injected }

   The injected snippets live in assets/ and are read verbatim, so the generated
   SVG template literals never have to survive nested string escaping.

   Every replacement must match exactly once; anything else throws, so an
   upstream change fails loudly instead of silently dropping the fix.
*/
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const MODULE_ID = 'qisi-container-fit';
const MODULE_FILE = path.join(__dirname, 'container-fit.js');
const ASSETS = path.join(__dirname, 'assets');
const readModule = () => fs.readFileSync(MODULE_FILE, 'utf8');
const readAsset = (name) => fs.readFileSync(path.join(ASSETS, name), 'utf8').replace(/\s+$/, '');
const NL = String.fromCharCode(10);
const DQ = String.fromCharCode(34);

function patchWithDetails(html) {
  assert.equal(typeof html, 'string', 'patch expects the full HTML string');
  if (html.includes('id=' + DQ + MODULE_ID + DQ)) return { html: html, edits: 0, injected: false };

  let out = html;
  const edits = [];

  function replace(anchor, next, label) {
    const count = out.split(anchor).length - 1;
    assert.equal(count, 1, 'Expected exactly one anchor for ' + label + ', found ' + count);
    out = out.replace(anchor, () => next);
    edits.push(label);
  }

  /* 1. Inject the geometry module immediately before the app script. */
  const APP_HEAD = '<script>/* 枝间 workbench: local-first, no external scripts or network requests. */';
  replace(APP_HEAD, '<script id=' + DQ + MODULE_ID + DQ + '>' + readModule().replace(/<\/script/gi, '<\\/script') + '</script>' + NL + APP_HEAD, 'inject container-fit module');

  /* 2. core.js: install the band helper next to the layout function. */
  const HELPER_ANCHOR = 'function layoutTree(m,{focusId=null,measure=';
  replace(HELPER_ANCHOR, readAsset('band-helper.js') + NL + HELPER_ANCHOR, 'core band helper');

  /* 3. graphics.js: install the title helper inside nodeMarkup, where b is in
        scope, so the plain title keeps centring from b.w and only shifts by fy. */
  const NM_ANCHOR = 'function nodeMarkup(m,b,{selected=false,match=false,controls=true}={}){' + NL + ' const n=m.nodes[b.id],';
  replace(NM_ANCHOR, 'function nodeMarkup(m,b,{selected=false,match=false,controls=true}={}){' + NL + readAsset('title-helper.js') + NL + ' const n=m.nodes[b.id],', 'graphics shift helpers');

  // Wrapped text uses the inscribed content width while a user-pinned node
  // width continues to describe the outer visible silhouette.
  replace('const lines=wrap(n.title,(n.nodeWidth||contentMax)-30,',
    'const __shapeWidth=globalThis.ZContainerFit?.contentWidthForShape(visual.shape,n.nodeWidth)||n.nodeWidth;const lines=wrap(n.title,(__shapeWidth||contentMax)-30,', 'shape-pinned text width');
  replace('minWidth:n.nodeWidth||min,minHeight:', 'minWidth:__shapeWidth||min,minHeight:', 'shape-pinned inline width');
  replace('titleWidth=inlineTitle?.w||(n.nodeWidth||Math.min(', 'titleWidth=inlineTitle?.w||(__shapeWidth||Math.min(', 'shape-pinned content width');
  /* 4. core.js box(): reconcile the box before children / span are computed, so
        the new size feeds the whole layout including sibling spacing. */
  const BOX_ANCHOR = 'const content=(n.images?.length||n.table)?Q.layout(n,{titleWidth,titleHeight,measure:(text,s,weight)=>measure(text,s,d,V.FONTS.sans,weight)}):null,w=content?.w||titleWidth,h=content?.h||titleHeight;';
  const BOX_NEXT = [
    'const content=(n.images?.length||n.table)?Q.layout(n,{titleWidth,titleHeight,measure:(text,s,weight)=>measure(text,s,d,V.FONTS.sans,weight)}):null,baseW=content?.w||titleWidth,baseH=content?.h||titleHeight;',
    'let w=baseW,h=baseH,boxDx=0,boxDy=0,boxRadius;',
    'const __CF=globalThis.ZContainerFit;',
    'if(__CF){const __bands=__cfBands({lines,lineH:size+6,titleHeight,widthOf:s=>measure(s,size,d,visual.stack,visual.weight),inlineTitle,content});',
    'const __fit=__CF.fitBox({shape:visual.shape,baseRadius:visual.radius,nodeWidth:n.nodeWidth?Math.max(n.nodeWidth,baseW):undefined,w:baseW,h:baseH,stackH:content?content.h:titleHeight,bands:__bands,padH:content?0:__CF.EDGE_CLEARANCE,policy:content?' + DQ + 'shape' + DQ + ':' + DQ + 'box' + DQ + '});',
    'if(__fit){w=__fit.w;h=__fit.h;boxDx=__fit.dx;boxDy=__fit.dy;boxRadius=__fit.radius;}}',
    'if(boxRadius===undefined&&__CF)boxRadius=__CF.drawnRadius(visual.shape,visual.radius,w,h);'
  ].join(NL + ' ');
  replace(BOX_ANCHOR, BOX_NEXT, 'core box() container fit');

  /* 5. core.js box(): publish the reconciled geometry on the box. */
  const RETURN_ANCHOR = 'return boxes[id]={id,w,h,size,lines,span,children,d,gap,shape:visual.shape,';
  replace(RETURN_ANCHOR, 'return boxes[id]={id,w,h,size,lines,span,children,d,gap,shape:visual.shape,radius:boxRadius,fitDx:boxDx,fitDy:boxDy,contentBaseWidth:baseW,contentBaseHeight:baseH,', 'core box() publish radius');

  /* 6. graphics.js: paint rx = ry from the reconciled radius. */
  const RADIUS_ANCHOR = 's=V.style(m,n,b.d,b.color),radius=Math.min(s.radius,b.h/2),fill=';
  replace(RADIUS_ANCHOR, 's=V.style(m,n,b.d,b.color),radius=(b.radius!==undefined?b.radius:Math.min(s.radius,b.h/2)),fill=', 'graphics radius source');

  const RECT_ANCHOR = '<rect class=' + DQ + 'node-box' + DQ + ' width=' + DQ + '${b.w}' + DQ + ' height=' + DQ + '${b.h}' + DQ + ' rx=' + DQ + '${radius}' + DQ;
  replace(RECT_ANCHOR, RECT_ANCHOR + ' ry=' + DQ + '${radius}' + DQ, 'graphics rect ry');

  /* 7. graphics.js: the title only needs the vertical offset (it centres from
        b.w itself); the media block needs both, because Q.markup still lays it
        out at the pre-fit width. Handling them separately avoids double-shifting. */
  /* 7. graphics.js: the title only needs the vertical offset (it centres from
        b.w itself); the media block needs both, because Q.markup still lays it
        out at the pre-fit width. Handling them separately avoids double-shifting.
        Both the anchor and the replacement are read from assets/, so the SVG
        template literals never have to survive nested string escaping. */
  const CONTENT_ANCHOR = readAsset('content-anchor.txt');
  const CONTENT_NEXT = readAsset('content-next.js');
  replace(CONTENT_ANCHOR, CONTENT_NEXT, 'graphics title shift');

  const MEDIA_ANCHOR = ' if(b.content)html+=Q.markup(b.content,V.FONTS.sans);';
  replace(MEDIA_ANCHOR, readAsset('media-next.js'), 'graphics media shift');

  const editorAnchor="const b=info.box,v=info.view;el.style.width=b.w+'px';el.style.fontSize=b.size+'px';el.style.transform='scale('+v.k+')';el.style.left=Math.max(8,Math.min(r.width-b.w*v.k-8,v.x+b.x*v.k))+'px';el.style.top=Math.max(8,Math.min(r.height-48,v.y+b.y*v.k))+'px';";
  const editorNext="const b=info.box,v=info.view,ew=b.contentBaseWidth||b.w,ex=b.x+(b.fitDx||0),ey=b.y+(b.fitDy||0);el.style.width=ew+'px';el.style.fontSize=b.size+'px';el.style.transform='scale('+v.k+')';el.style.left=Math.max(8,Math.min(r.width-ew*v.k-8,v.x+ex*v.k))+'px';el.style.top=Math.max(8,Math.min(r.height-48,v.y+ey*v.k))+'px';";
  replace(editorAnchor,editorNext,'editor content viewport');

  return { html: out, edits: edits.length, injected: true };
}

/* Public contract shared with the sibling patches. */
function patch(html) { return patchWithDetails(html).html; }

module.exports = { patch, patchWithDetails, readModule, MODULE_ID, MODULE_FILE };
