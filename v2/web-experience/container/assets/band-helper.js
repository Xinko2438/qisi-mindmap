function __cfBands(spec){const out=[];
 if(spec.inlineTitle&&spec.inlineTitle.lines){for(const l of spec.inlineTitle.lines)out.push({w:l.w,h:l.h,top:l.y});}
 else{const lh=spec.lineH,lines=spec.lines||[],blockH=lines.length*lh;const top0=Math.max(0,((spec.titleHeight||blockH)-blockH)/2);for(let i=0;i<lines.length;i++)out.push({w:spec.widthOf(lines[i]),h:lh,top:top0+i*lh});}
 if(spec.content){const c=spec.content;for(const im of(c.images||[]))out.push({w:im.w,h:im.h,top:im.y});if(c.table)out.push({w:c.table.w,h:c.table.h,top:c.table.y});}
 return out;}
