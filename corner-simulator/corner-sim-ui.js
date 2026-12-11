(function(){
  'use strict';
  const M=window.CornerSim,ns='http://www.w3.org/2000/svg';
  const $=id=>document.getElementById(id);
  const dom={
    form:$('settings'),svg:$('scene'),svgB:$('scene-b'),
    figureGrid:$('figure-grid'),figureA:$('figure-a'),figureB:$('figure-b'),
    slotHeadA:$('slot-head-a'),slotTitleA:$('slot-title-a'),slotTitleB:$('slot-title-b'),
    slotTagA:$('slot-tag-a'),slotTagB:$('slot-tag-b'),
    slotDataA:$('slot-data-a'),slotDataB:$('slot-data-b'),
    slotSummaryA:$('slot-summary-a'),slotSummaryB:$('slot-summary-b'),
    slotPartsA:$('slot-parts-a'),slotPartsB:$('slot-parts-b'),
    cards:$('contacts'),summary:$('summary'),compareResults:$('compare-results'),
    compareToggle:$('compare-toggle'),compareBar:$('compare-bar'),compareDiff:$('compare-diff'),
    laneSelectA:$('lane-select-a'),laneSelectB:$('lane-select-b'),compareSameCar:$('compare-same-car'),
    viewBtnSplit:$('view-btn-split'),viewBtnOverlay:$('view-btn-overlay'),
    compareSwap:$('compare-swap'),
    dragStatus:$('drag-status'),error:$('validation'),warning:$('warning-note'),
    position:$('position'),play:$('play'),
    turnLeft:$('turn-left'),turnRight:$('turn-right'),
    auxSymmetric:$('aux-symmetric')
  };
  const SNAP_GRAB_PX=36;
  let slots={A:M.clone(M.DEFAULTS),B:null};
  let states={A:null,B:null};
  let cameras={A:null,B:null};
  let activeSlot='A',compareMode=false,compareView='split';
  let last=null,raf=0,animation=null,previousTime=null,resize=null,cameraKey=null,camera=null;
  let dragState=null,hoverState=null,selectedAuxId=null;
  const f=(v,n=2)=>Number(v).toFixed(n),degrees=r=>r*180/Math.PI;

  // Build 5-lane presets (1道最内 ~ 5道最外 + 直道) and compare lane selectors
  $('curve-presets').innerHTML=M.CURVE_PRESETS.map(p=>`<button type="button" class="preset-btn" data-radius="${p.radius}" title="${p.desc}">${p.name}${Number.isFinite(p.radius)?` R${p.radius}`:''}</button>`).join('');
  const laneOptionsHtml=M.CURVE_PRESETS.map(p=>`<option value="${p.id}">${p.name}${Number.isFinite(p.radius)?` · R${p.radius}`:' · κ=0'}</option>`).join('');
  dom.laneSelectA.innerHTML=laneOptionsHtml;
  dom.laneSelectB.innerHTML=laneOptionsHtml;
  dom.laneSelectA.value='lane-1';
  dom.laneSelectB.value='lane-5';

  function presetForCurvature(k){
    return M.CURVE_PRESETS.find(p=>Number.isFinite(p.radius)?Math.abs(k-1/p.radius)<1e-5:k===0)||null;
  }
  function laneTitle(cfg){
    const p=presetForCurvature(cfg.curvature);
    if(p)return `${p.name}${Number.isFinite(p.radius)?` · R${p.radius}`:' · κ=0'}`;
    return cfg.curvature===0?'直道 · κ=0':`自定义 · R${f(1/cfg.curvature,0)}`;
  }

  // Build auxiliary roller controls
  function auxMarkup(a){
    return `<section class="aux-card" data-aux="${a.id}">
      <div class="aux-head">
        <label class="toggle"><input type="checkbox" data-field="enabled" ${a.enabled?'checked':''}><span>${a.name}</span></label>
        <span class="aux-note">画布可拖动</span>
      </div>
      <div class="aux-fields">
        <label class="field"><span class="field-head"><span>横向 x</span><span>mm</span></span><input type="number" data-field="x" value="${a.x}" min="-80" max="80" step="0.2"></label>
        <label class="field"><span class="field-head"><span>纵向 y</span><span>mm</span></span><input type="number" data-field="y" value="${a.y}" min="-120" max="120" step="0.2"></label>
        <label class="field span-2"><span class="field-head"><span>导轮外径</span><span>mm</span></span>
          <select data-field="preset">
            <option value="19">19 mm</option><option value="17">17 mm</option><option value="13">13 mm</option>
            <option value="12">12 mm</option><option value="11">11 mm</option><option value="9">9 mm</option>
            <option value="custom">自定义</option>
          </select>
        </label>
        <label class="field span-2 custom" hidden><span class="field-head"><span>自定义外径</span><span>mm</span></span><input type="number" data-field="diameter" value="${a.diameter}" min="5" max="30" step="0.5"></label>
      </div>
    </section>`;
  }
  $('aux-settings').innerHTML=M.DEFAULTS.auxRollers.map(auxMarkup).join('');

  function mirrorId(id){
    return id.endsWith('-l')?id.slice(0,-2)+'-r':id.slice(0,-2)+'-l';
  }
  function syncCurvature(source){
    const n=$('curvature-input'),slider=$('curvature-slider');
    if(source==='slider')n.value=slider.value;
    const v=n.valueAsNumber;
    if(Number.isFinite(v)&&v>=0){
      slider.max=String(Math.max(0.003,v));
      slider.value=String(v);
      const note=$('lane-radius-note');
      if(v===0){
        note.textContent='当前：直道（R = ∞，固定道宽 110 mm）';
      }else{
        const R=1/v,half=M.LANE_WIDTH/2;
        const matched=M.CURVE_PRESETS.find(p=>Number.isFinite(p.radius)&&Math.abs(v-1/p.radius)<1e-5);
        const tag=matched?`五轨 ${matched.name}（${matched.desc}）· `:'自定义曲率 · ';
        note.textContent=`${tag}中心 R ${f(R,1)} / 内壁 ${f(R-half,1)} / 外壁 ${f(R+half,1)} mm`;
      }
    }
    for(const btn of $('curve-presets').querySelectorAll('.preset-btn')){
      const r=Number(btn.dataset.radius);
      const targetK=Number.isFinite(r)?1/r:0;
      btn.classList.toggle('is-active',Number.isFinite(v)&&Math.abs(v-targetK)<1e-5);
    }
  }
  function applyConfigToForm(cfg){
    $('curvature-input').value=f(cfg.curvature,8);
    syncCurvature('number');
    dom.turnLeft.classList.toggle('is-active',cfg.turnDir!=='right');
    dom.turnRight.classList.toggle('is-active',cfg.turnDir==='right');
    dom.position.value=cfg.position;
    $('roller-base').value=cfg.rollerBase;
    $('front-main-width').value=cfg.frontMainWidth;
    $('rear-main-width').value=cfg.rearMainWidth;
    $('front-main-diameter').value=cfg.frontMainDiameter;
    $('rear-main-diameter').value=cfg.rearMainDiameter;
    dom.auxSymmetric.checked=Boolean(cfg.auxSymmetric);
    const PRESET_VALUES=['19','17','13','12','11','9'];
    for(const a of cfg.auxRollers||M.DEFAULTS.auxRollers){
      const row=document.querySelector(`[data-aux="${a.id}"]`);
      row.querySelector('[data-field="enabled"]').checked=a.enabled;
      row.querySelector('[data-field="x"]').value=a.x;
      row.querySelector('[data-field="y"]').value=a.y;
      const dStr=String(a.diameter);
      const pVal=(a.preset==='custom'||!PRESET_VALUES.includes(dStr))?'custom':dStr;
      row.querySelector('[data-field="preset"]').value=pVal;
      row.querySelector('.custom').hidden=pVal!=='custom';
      row.querySelector('[data-field="diameter"]').value=a.diameter;
    }
  }
  function setDefaults(){
    const base=M.clone(M.DEFAULTS);
    if(compareMode){
      base.curvature=slots[activeSlot]?.curvature??M.DEFAULTS.curvature;
      base.turnDir=slots[activeSlot]?.turnDir??M.DEFAULTS.turnDir;
      base.position=slots[activeSlot]?.position??M.DEFAULTS.position;
      slots[activeSlot]=base;
    }else{
      slots.A=base;
    }
    applyConfigToForm(base);
    update();
  }
  function readConfig(){
    const cfg={
      curvature:$('curvature-input').valueAsNumber,
      laneWidth:M.LANE_WIDTH,
      turnDir:dom.turnRight.classList.contains('is-active')?'right':'left',
      position:dom.position.valueAsNumber,
      rollerBase:$('roller-base').valueAsNumber,
      frontMainWidth:$('front-main-width').valueAsNumber,
      rearMainWidth:$('rear-main-width').valueAsNumber,
      frontMainDiameter:$('front-main-diameter').valueAsNumber,
      rearMainDiameter:$('rear-main-diameter').valueAsNumber,
      auxSymmetric:dom.auxSymmetric.checked,
      auxRollers:[]
    };
    for(const base of M.DEFAULTS.auxRollers){
      const row=document.querySelector(`[data-aux="${base.id}"]`),q=k=>row.querySelector(`[data-field="${k}"]`);
      const enabled=q('enabled').checked,preset=q('preset').value;
      row.classList.toggle('disabled',!enabled);
      row.querySelector('.custom').hidden=preset!=='custom';
      for(const el of row.querySelectorAll('.aux-fields input,.aux-fields select'))el.disabled=!enabled;
      cfg.auxRollers.push({
        id:base.id,side:base.side,end:base.end,name:base.name,enabled,
        x:q('x').valueAsNumber,y:q('y').valueAsNumber,
        diameter:preset==='custom'?q('diameter').valueAsNumber:Number(preset),preset
      });
    }
    return cfg;
  }

  function element(svg,tag,attrs={},parent=svg){const node=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))node.setAttribute(k,v);parent.appendChild(node);return node;}
  function label(svg,x,y,text,attrs={}){const n=element(svg,'text',{x,y,fill:'#5a7076','font-size':11,'text-anchor':'middle',...attrs});n.textContent=text;return n;}

  // World (wx, wy) -> track-aligned frame (lx right, ly forward/up) centered at cl
  function worldToTrack(wx,wy,cl){
    const dx=wx-cl.x,dy=wy-cl.y,c=Math.cos(-cl.heading),s=Math.sin(-cl.heading);
    return {x:c*dx-s*dy,y:s*dx+c*dy};
  }
  function trackToWorld(lx,ly,cl){
    const c=Math.cos(cl.heading),s=Math.sin(cl.heading);
    return {x:cl.x+c*lx-s*ly,y:cl.y+s*lx+c*ly};
  }

  function fixedCamera(stateList,W,H){
    if(dragState)return dragState.startCamera;
    const stripped=stateList.map(s=>({
      laneWidth:s.cfg.laneWidth,rollerBase:s.cfg.rollerBase,
      frontMainWidth:s.cfg.frontMainWidth,rearMainWidth:s.cfg.rearMainWidth,
      aux:s.cfg.auxRollers.filter(a=>a.enabled).map(a=>[a.x,a.y,a.diameter])
    }));
    const key=JSON.stringify([stripped,W,H]);
    if(key===cameraKey)return camera;
    const auxMaxSpanX=Math.max(0,...stateList.flatMap(s=>(s.cfg.auxRollers||[]).filter(a=>a.enabled).map(a=>(Math.abs(a.x)+a.diameter/2)*2)));
    const auxMaxSpanY=Math.max(0,...stateList.flatMap(s=>(s.cfg.auxRollers||[]).filter(a=>a.enabled).map(a=>(Math.abs(a.y)+a.diameter/2)*2)));
    const maxW=Math.max(...stateList.map(s=>s.cfg.laneWidth),auxMaxSpanX,115);
    const maxL=Math.max(...stateList.map(s=>s.cfg.rollerBase),auxMaxSpanY,130);
    const halfX=maxW*0.92;
    const halfY=maxL*0.86;
    const xmin=-halfX,xmax=halfX,ymin=-halfY,ymax=halfY;
    const pad={l:22,r:22,t:38,b:30};
    const scale=Math.min((W-pad.l-pad.r)/(xmax-xmin),(H-pad.t-pad.b)/(ymax-ymin));
    camera={
      xmin,xmax,ymin,ymax,scale,
      left:(W-(xmax-xmin)*scale)/2,
      top:pad.t+Math.max(0,(H-pad.t-pad.b-(ymax-ymin)*scale)/2)
    };
    cameraKey=key;
    return camera;
  }

  function drawCar(svg,s,P,scale,W,opts={}){
    const ghost=Boolean(opts.ghost);
    const g=element(svg,'g',ghost?{opacity:'0.42','data-layer':'ghost-car'}:{'data-layer':'car'});
    const ghostColor=opts.ghostSlot==='B'?'#7d4399':'#246e92';
    const line=(a,b,attrs={})=>element(svg,'line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#4c636a','stroke-width':1.6,...attrs},g);

    // Subtle chassis outline box for visual orientation
    const hw=Math.min(s.geometry.xf,s.geometry.xr)*0.55;
    const hl=s.geometry.halfL*0.72;
    const bodyPts=[{x:-hw,y:hl},{x:hw,y:hl},{x:hw,y:-hl},{x:-hw,y:-hl}].map(p=>{
      const w=M.transform(p,s.pose);const pt=P(w.x,w.y);return `${pt.x},${pt.y}`;
    }).join(' ');
    element(svg,'polygon',{points:bodyPts,fill:ghost?'none':'rgba(218,229,231,.38)',stroke:ghost?ghostColor:'#b5c6cb','stroke-width':1,'stroke-dasharray':ghost?'3 3':'none'},g);

    // T-frame & roller arms
    for(const arm of s.arms){
      const a=P(arm.wa.x,arm.wa.y),b=P(arm.wb.x,arm.wb.y);
      const attrs={stroke:ghost?ghostColor:(arm.aux?'#5e8ea6':'#2d4a54'),'stroke-width':arm.aux?1.5:2.1,'stroke-linecap':'round'};
      if(ghost||arm.aux)attrs['stroke-dasharray']=ghost?'4 3':'3 2';
      line(a,b,attrs);
    }

    // Draw non-touching rollers first, then touching rollers on top so active contacts stand out clearly
    const ordered=[
      ...s.rollers.filter(r=>!r.touching&&r.kind==='aux'),
      ...s.rollers.filter(r=>!r.touching&&r.kind==='main'),
      ...s.rollers.filter(r=>r.touching&&r.kind==='main'),
      ...s.rollers.filter(r=>r.touching&&r.kind==='aux'),
    ];
    const badges=[];
    for(const r of ordered){
      const p=P(r.wx,r.wy),rad=r.r*scale;
      const isAux=r.kind==='aux';
      const isHit=!ghost&&r.touching;
      const hitColor=r.touchingInner?'#d93829':'#0e9f6e';
      const hitFill=r.touchingInner?'rgba(217,56,41,.24)':'rgba(14,159,110,.24)';
      if(isHit){
        element(svg,'circle',{cx:p.x,cy:p.y,r:rad+4.5,fill:r.touchingInner?'rgba(217,56,41,.10)':'rgba(14,159,110,.12)',stroke:hitColor,'stroke-width':1.8,'stroke-dasharray':'3 2',class:'contact-ring'},g);
      }
      const stroke=ghost?ghostColor:(isHit?hitColor:isAux?'#246e92':'#2d4a54');
      const fill=ghost?'none':(isHit?hitFill:(isAux?'rgba(36,110,146,.16)':'rgba(255,255,255,.86)'));
      const attrs={cx:p.x,cy:p.y,r:rad,fill,stroke,'stroke-width':ghost?1.7:(isHit?3:2),'data-roller':r.id};
      if(ghost)attrs['stroke-dasharray']='4 3';
      element(svg,'circle',attrs,g);
      if(!ghost){
        element(svg,'circle',{cx:p.x,cy:p.y,r:Math.max(2.4,rad*0.20),fill:isHit?hitColor:'#fff',stroke:isHit?'#fff':(isAux?'#246e92':'#61767d'),'stroke-width':1.3},g);
      }
      // Wall contact highlight ring + dot + callout badge queue
      if(r.touchingOuter){
        const q=P(r.outerContact.x,r.outerContact.y);
        if(!ghost){
          element(svg,'circle',{cx:q.x,cy:q.y,r:8.5,fill:'rgba(14,159,110,.18)',stroke:'#0e9f6e','stroke-width':1.8,class:'contact-ring'},g);
        }
        element(svg,'circle',{cx:q.x,cy:q.y,r:ghost?3.4:4.6,fill:ghost?'#fff':'#0e9f6e',stroke:ghost?ghostColor:'#fff','stroke-width':ghost?1.6:1.5,'data-contact-point':r.id},g);
        if(!ghost)badges.push({r,q,p,kind:'outer',color:'#0e9f6e',text:`触壁·${r.name.replace('导轮','')}`});
      }
      if(r.touchingInner){
        const q=P(r.innerContact.x,r.innerContact.y);
        if(!ghost){
          element(svg,'circle',{cx:q.x,cy:q.y,r:8.5,fill:'rgba(217,56,41,.18)',stroke:'#d93829','stroke-width':1.8,class:'contact-ring'},g);
        }
        element(svg,'circle',{cx:q.x,cy:q.y,r:ghost?3.4:4.6,fill:ghost?'#fff':'#d93829',stroke:ghost?ghostColor:'#fff','stroke-width':ghost?1.6:1.5,'data-contact-point':r.id},g);
        if(!ghost)badges.push({r,q,p,kind:'inner',color:'#d93829',text:`触内·${r.name.replace('导轮','')}`});
      }
      // Show small gap dashed line for near-outer-wall rollers that are not touching
      if(!ghost&&!r.touchingOuter&&r.outerGap<10&&r.outerGap*scale>2.5){
        const edge=P(r.wx-r.outerContact.nx*r.r,r.wy-r.outerContact.ny*r.r);
        const q=P(r.outerContact.x,r.outerContact.y);
        line(edge,q,{stroke:'#ba7330','stroke-width':1.2,'stroke-dasharray':'2 2'});
      }
    }
    // Render staggered callout badges for touching rollers
    if(!ghost&&badges.length){
      badges.sort((a,b)=>a.q.y-b.q.y);
      let lastLeftY=-Infinity,lastRightY=-Infinity;
      for(const b of badges){
        const onRight=b.q.x>=W/2;
        const bw=Math.max(76,b.text.length*9.5+14),bh=19;
        let bx=onRight?Math.min(W-bw-6,b.q.x+14):Math.max(6,b.q.x-bw-14);
        let by=b.q.y-bh/2;
        if(onRight){if(by<lastRightY+bh+4)by=lastRightY+bh+4;lastRightY=by;}
        else{if(by<lastLeftY+bh+4)by=lastLeftY+bh+4;lastLeftY=by;}
        by=Math.max(30,by);
        const anchorX=onRight?bx:bx+bw;
        element(svg,'line',{x1:b.q.x,y1:b.q.y,x2:anchorX,y2:by+bh/2,stroke:b.color,'stroke-width':1.2,'stroke-dasharray':'2 2',opacity:'0.8'},g);
        element(svg,'rect',{x:bx,y:by,width:bw,height:bh,rx:4,fill:b.color,'data-contact-badge':b.r.id},g);
        label(svg,bx+bw/2,by+13,b.text,{'font-size':10,fill:'#fff','font-weight':'600'});
      }
    }
  }

  function drawInteractionOverlay(svg,s,P,scale,W){
    const activeDrag=dragState&&dragState.svg===svg?dragState:null;
    const activeHover=!activeDrag&&hoverState&&hoverState.svg===svg?hoverState:null;
    const g=element(svg,'g',{'data-layer':'drag-overlay','pointer-events':'none'});

    // Draw persistent selection ring for keyboard-nudgeable auxiliary roller
    if(selectedAuxId&&(!activeDrag||activeDrag.target.id!==selectedAuxId)){
      const sr=s.rollers.find(x=>x.id===selectedAuxId&&x.kind==='aux');
      if(sr){
        const sc=P(sr.wx,sr.wy),srPx=Math.max(10,sr.r*scale+6);
        element(svg,'circle',{cx:sc.x,cy:sc.y,r:srPx,fill:'rgba(36,110,146,.08)',stroke:'#246e92','stroke-width':2.2,'data-selected-ring':sr.id},g);
      }
    }

    const item=activeDrag||activeHover;
    if(!item)return;
    const r=s.rollers.find(x=>x.id===item.target.id);
    if(!r)return;
    const center=P(r.wx,r.wy),rPx=Math.max(10,r.r*scale+6);
    const color=activeDrag?'#138361':'#246e92';
    element(svg,'circle',{cx:center.x,cy:center.y,r:rPx,fill:'rgba(36,110,146,.10)',stroke:color,'stroke-width':2,'stroke-dasharray':activeDrag?'none':'4 3'},g);
    if(activeHover&&item.target.snapped&&activeHover.pointerSvg){
      element(svg,'line',{x1:activeHover.pointerSvg.x,y1:activeHover.pointerSvg.y,x2:center.x,y2:center.y,stroke:'#246e92','stroke-width':1.2,'stroke-dasharray':'2 3',opacity:'0.75'},g);
    }
    let text=activeDrag?`${r.name}  x ${f(r.x,1)} · y ${f(r.y,1)} mm`:`拖动${r.name}${item.target.snapped?'（已吸附）':''}`;
    if(activeDrag&&activeDrag.snaps.length)text+=` · ${activeDrag.snaps.join(' / ')}`;
    const pillW=Math.max(115,text.length*7.2+16);
    const pillX=Math.max(8,Math.min(W-pillW-8,center.x-pillW/2));
    const pillY=Math.max(30,center.y-rPx-26);
    element(svg,'rect',{x:pillX,y:pillY,width:pillW,height:21,rx:5,fill:activeDrag?'#163d47':'rgba(32,56,63,.88)'},g);
    label(svg,pillX+pillW/2,pillY+14,text,{'font-size':10.5,fill:'#fff'});
  }

  function drawScene(svg,s,slot,opts={}){
    const rect=svg.getBoundingClientRect(),W=Math.max(300,rect.width),H=Math.max(320,rect.height);
    svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.replaceChildren();
    const cam=fixedCamera(opts.cameraStates||[s],W,H);
    cameras[slot]=cam;
    const {xmin,ymax,scale,left,top}=cam;
    const cl=s.centerline;
    const P=(wx,wy)=>{const p=worldToTrack(wx,wy,cl);return {x:left+(p.x-xmin)*scale,y:top+(ymax-p.y)*scale};};

    const defs=element(svg,'defs'),clipId=`lane-clip-${slot}`,clip=element(svg,'clipPath',{id:clipId},defs);
    element(svg,'rect',{x:10,y:28,width:W-20,height:H-40},clip);
    const trackGroup=element(svg,'g',{'clip-path':`url(#${clipId})`,'data-layer':'track'});

    // Sample lane walls along s around current station
    const span=Math.max(s.cfg.rollerBase*2.4,320);
    const sMin=s.pose.station-span,sMax=s.pose.station+span,steps=160;
    const outerPts=[],innerPts=[],centerPts=[];
    for(let i=0;i<=steps;i++){
      const st=sMin+(sMax-sMin)*i/steps;
      const po=M.wallPointAt(st,'outer',s.track);
      const pi=M.wallPointAt(st,'inner',s.track);
      const pc=M.centerlineAt(st,s.track);
      outerPts.push(P(po.x,po.y));
      innerPts.push(P(pi.x,pi.y));
      centerPts.push(P(pc.x,pc.y));
    }
    const lanePoly=[...outerPts,...innerPts.slice().reverse()].map(p=>`${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    element(svg,'polygon',{points:lanePoly,fill:'#eef3f1',stroke:'none'},trackGroup);

    // Centerline & entry marker s = 0
    const pathOf=pts=>pts.map((p,i)=>`${i?'L':'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    element(svg,'path',{d:pathOf(centerPts),fill:'none',stroke:'#cedadd','stroke-width':1,'stroke-dasharray':'5 5'},trackGroup);

    // Distance ticks every 40mm along lane
    for(let st=Math.ceil(sMin/40)*40;st<=sMax;st+=40){
      const po=P(M.wallPointAt(st,'outer',s.track).x,M.wallPointAt(st,'outer',s.track).y);
      const pi=P(M.wallPointAt(st,'inner',s.track).x,M.wallPointAt(st,'inner',s.track).y);
      element(svg,'line',{x1:pi.x,y1:pi.y,x2:po.x,y2:po.y,stroke:st===0?'#b5c8ce':'#e0e9e6','stroke-width':st===0?1.3:0.9,'stroke-dasharray':st===0?'4 3':'none'},trackGroup);
    }
    // Entry point label if visible
    if(Number.isFinite(s.track.R)){
      const p0=P(M.wallPointAt(0,'outer',s.track).x,M.wallPointAt(0,'outer',s.track).y);
      if(p0.y>40&&p0.y<H-20&&p0.x>30&&p0.x<W-30){
        label(svg,p0.x+(s.track.dir>0?26:-26),p0.y+4,'入弯 s=0',{'font-size':10,fill:'#6c838a'});
      }
    }

    // Outer & inner walls
    element(svg,'path',{d:pathOf(outerPts),fill:'none',stroke:'#4c666e','stroke-width':2.4},trackGroup);
    element(svg,'path',{d:pathOf(innerPts),fill:'none',stroke:'#7e939a','stroke-width':2},trackGroup);

    // Top banner labels
    const dirLabel=s.cfg.turnDir==='right'?'右弯 · 外壁在左':'左弯 · 外壁在右';
    const banner=opts.ghostState
      ?`道次叠图：实线 ${laneTitle(s.cfg)} · 虚线 ${laneTitle(opts.ghostState.cfg)}`
      :`↑ 车头 · ${dirLabel}`;
    label(svg,W/2,19,banner,{'font-size':W<460?10:11.5,fill:'#7b8e94'});

    // In overlay compare mode, also draw comparison lane's outer wall as dashed reference if curvature differs
    if(opts.ghostState&&Math.abs(opts.ghostState.cfg.curvature-s.cfg.curvature)>1e-6){
      const gCl=opts.ghostState.centerline;
      const gOuter=[];
      for(let i=0;i<=steps;i++){
        const st=sMin+(sMax-sMin)*i/steps;
        const po=M.wallPointAt(st,'outer',opts.ghostState.track);
        const rel=worldToTrack(po.x,po.y,gCl);
        gOuter.push({x:left+(rel.x-xmin)*scale,y:top+(ymax-rel.y)*scale});
      }
      element(svg,'path',{d:pathOf(gOuter),fill:'none',stroke:opts.ghostSlot==='B'?'#8b4ca8':'#246e92','stroke-width':1.5,'stroke-dasharray':'5 4',opacity:'0.55'},trackGroup);
    }

    if(opts.ghostState){
      const gCl=opts.ghostState.centerline;
      const Pg=(wx,wy)=>{const p=worldToTrack(wx,wy,gCl);return {x:left+(p.x-xmin)*scale,y:top+(ymax-p.y)*scale};};
      drawCar(svg,opts.ghostState,Pg,scale,W,{ghost:true,ghostSlot:opts.ghostSlot});
    }
    drawCar(svg,s,P,scale,W,{ghost:false});
    drawInteractionOverlay(svg,s,P,scale,W);

    // Scale bar (20 mm)
    const bar=20*scale;
    if(bar<W*0.35){
      element(svg,'line',{x1:W-18-bar,y1:H-12,x2:W-18,y2:H-12,stroke:'#83999f','stroke-width':1.5});
      label(svg,W-18-bar/2,H-17,'20 mm',{'font-size':10,fill:'#748b92'});
    }
  }

  function formatRollerStatus(r){
    if(r.touchingOuter&&r.touchingInner)return '内外同时触壁';
    if(r.touchingOuter)return '触外壁';
    if(r.touchingInner)return '触内壁';
    const gap=Math.min(r.outerGap,r.innerGap);
    const side=r.outerGap<=r.innerGap?'距外':'距内';
    return `${side} ${gap<0.01?'<0.01':f(gap,2)} mm`;
  }
  function resultText(s){
    if(s.jammed)return '当前设置过宽或弯道过急，导轮同时挤压内外壁（可能卡道）。';
    const outNames=s.outerContacts.map(r=>r.name);
    const inNames=s.innerContacts.map(r=>r.name);
    if(outNames.length&&inNames.length)return `外壁接触：${outNames.join('、')}；内壁同时触及：${inNames.join('、')}。`;
    if(outNames.length){
      const auxOut=s.outerContacts.filter(r=>r.kind==='aux');
      const mainOut=s.outerContacts.filter(r=>r.kind==='main');
      if(auxOut.length&&!mainOut.some(r=>r.end==='front'))return `${outNames.join('、')}触外壁（前辅助导轮接管前部触壁）。`;
      return `外壁接触：${outNames.join('、')}。`;
    }
    return '当前无导轮触壁。';
  }
  function partItems(s){
    return s.rollers.map(r=>({
      key:r.id,name:r.name,kind:r.kind,
      touchingOuter:r.touchingOuter,touchingInner:r.touchingInner,
      outerGap:r.outerGap,innerGap:r.innerGap,
      text:formatRollerStatus(r)
    }));
  }
  function updateStrip(s,suffix=''){
    $(`yaw${suffix}`).textContent=`${degrees(s.pose.yaw)>=0?'+':''}${f(degrees(s.pose.yaw),2)}°`;
    $(`outer-count${suffix}`).textContent=`${s.outerContacts.length} / ${s.rollers.length}`;
    $(`inner-gap${suffix}`).textContent=s.jammed?'卡道':`${f(s.minInnerGap,2)} mm`;
    $(`max-width${suffix}`).textContent=`${f(s.maxWidth,1)} mm`;
  }

  function renderCompareUI(){
    dom.compareToggle.setAttribute('aria-pressed',compareMode?'true':'false');
    dom.compareToggle.textContent=compareMode?'退出对比':'道次对比';
    dom.compareBar.hidden=!compareMode;
    dom.compareDiff.hidden=!compareMode;
    dom.viewBtnSplit.classList.toggle('is-active',compareView==='split');
    dom.viewBtnOverlay.classList.toggle('is-active',compareView==='overlay');
    const isSplit=compareMode&&compareView==='split';
    const isOverlay=compareMode&&compareView==='overlay';
    dom.figureGrid.classList.toggle('is-split',isSplit);
    dom.slotHeadA.hidden=!isSplit;
    dom.figureB.hidden=!isSplit;
    dom.slotDataA.hidden=!isSplit;
    dom.slotDataB.hidden=!isSplit;
    dom.figureA.classList.toggle('is-active-slot',!compareMode||activeSlot==='A');
    dom.figureB.classList.toggle('is-active-slot',compareMode&&activeSlot==='B');
    if(slots.A){
      dom.slotTitleA.textContent=laneTitle(slots.A);
      const pA=presetForCurvature(slots.A.curvature);
      if(pA)dom.laneSelectA.value=pA.id;
    }
    if(slots.B){
      dom.slotTitleB.textContent=laneTitle(slots.B);
      const pB=presetForCurvature(slots.B.curvature);
      if(pB)dom.laneSelectB.value=pB.id;
    }
    const sameCar=dom.compareSameCar.checked;
    dom.slotTagA.textContent=sameCar?'同车联动':(activeSlot==='A'?'编辑中':'点击编辑');
    dom.slotTagB.textContent=sameCar?'同车联动':(activeSlot==='B'?'编辑中':'点击编辑');
    dom.summary.hidden=compareMode;
    dom.cards.hidden=compareMode;
    dom.compareResults.hidden=!isOverlay;
  }

  function renderSplitParts(container,keys,mapSelf,mapOther){
    container.replaceChildren();
    for(const k of keys){
      const self=mapSelf.get(k),other=mapOther.get(k),name=(self||other).name;
      const changed=(!self||!other)||(self.touchingOuter!==other.touchingOuter)||(self.touchingInner!==other.touchingInner)||Math.abs(self.outerGap-other.outerGap)>0.05;
      const cls=!self?'muted':self.touchingInner?'inner':self.touchingOuter?'on':'off';
      const row=document.createElement('div');
      row.className=`slot-part-row ${cls}${changed?' is-diff':''}`;
      const l=document.createElement('span'),v=document.createElement('strong');
      l.textContent=name;v.textContent=self?self.text:'未启用';
      row.append(l,v);
      container.appendChild(row);
    }
  }

  function renderCompareResults(sA,sB){
    const diffs=M.diffConfigs(sA.cfg,sB.cfg);
    const dYaw=degrees(sB.pose.yaw-sA.pose.yaw);
    const dInner=sB.minInnerGap-sA.minInnerGap;
    dom.compareDiff.replaceChildren();
    for(const txt of [
      `对比：${laneTitle(sA.cfg)} vs ${laneTitle(sB.cfg)}`,
      `偏航差 Δ(右−左)：${dYaw>=0?'+':''}${f(dYaw,2)}°`,
      `内壁余量差：${dInner>=0?'+':''}${f(dInner,2)} mm`
    ]){
      const chip=document.createElement('span');chip.className='diff-chip';chip.textContent=txt;dom.compareDiff.appendChild(chip);
    }
    if(diffs.length){
      const lbl=document.createElement('span');lbl.textContent='车况差异：';dom.compareDiff.appendChild(lbl);
      for(const d of diffs){const chip=document.createElement('span');chip.className='diff-chip';chip.textContent=d;dom.compareDiff.appendChild(chip);}
    }

    const mapA=new Map(partItems(sA).map(i=>[i.key,i]));
    const mapB=new Map(partItems(sB).map(i=>[i.key,i]));
    const keys=[];
    for(const k of [...mapA.keys(),...mapB.keys()])if(!keys.includes(k))keys.push(k);

    if(compareView==='split'){
      dom.slotSummaryA.textContent=resultText(sA);
      dom.slotSummaryB.textContent=resultText(sB);
      renderSplitParts(dom.slotPartsA,keys,mapA,mapB);
      renderSplitParts(dom.slotPartsB,keys,mapB,mapA);
      return;
    }

    const titleA=laneTitle(sA.cfg),titleB=laneTitle(sB.cfg);
    const rowsHtml=keys.map(k=>{
      const a=mapA.get(k),b=mapB.get(k),name=(a||b).name;
      const clsA=!a?'muted':a.touchingInner?'inner':a.touchingOuter?'on':'off';
      const clsB=!b?'muted':b.touchingInner?'inner':b.touchingOuter?'on':'off';
      const changed=(!a||!b)||(a.touchingOuter!==b.touchingOuter)||(a.touchingInner!==b.touchingInner)||Math.abs(a.outerGap-b.outerGap)>0.05;
      return `<tr class="${changed?'is-diff':''}"><td>${name}</td><td class="${clsA}">${a?a.text:'未启用'}</td><td class="${clsB}">${b?b.text:'未启用'}</td></tr>`;
    }).join('');
    dom.compareResults.innerHTML=`
      <div class="compare-summary-grid">
        <article class="compare-summary-card"><header><strong><i class="slot-dot a"></i> ${titleA}</strong><span class="compare-delta">偏航 ${f(degrees(sA.pose.yaw),2)}° · 触外壁 ${sA.outerContacts.length}</span></header><p>${resultText(sA)}</p></article>
        <article class="compare-summary-card slot-b"><header><strong><i class="slot-dot b"></i> ${titleB}</strong><span class="compare-delta">偏航 ${f(degrees(sB.pose.yaw),2)}° · 触外壁 ${sB.outerContacts.length}</span></header><p>${resultText(sB)}</p></article>
      </div>
      <table class="compare-table" aria-label="指定道次导轮触壁对比">
        <thead><tr><th>导轮</th><th>${titleA}</th><th>${titleB}</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
  }

  function renderAll(){
    renderCompareUI();
    const sActive=states[activeSlot];
    if(!sActive)return;
    $('position-value').textContent=`s = ${f(sActive.pose.station,1)} mm`;
    $('chassis-summary').textContent=`${compareMode?`正在编辑车况 ${activeSlot} · `:''}道宽 ${f(sActive.cfg.laneWidth,1)} mm · 中心线半径 ${Number.isFinite(sActive.track.R)?f(sActive.track.R,1)+' mm':'∞'} · 含辅轮总长 ${f(sActive.maxLength,1)} / 165 mm`;
    dom.warning.hidden=!(sActive.maxWidth>105.05||sActive.maxLength>165.05||sActive.jammed);
    dom.warning.textContent=sActive.jammed
      ?'当前导轮布局在该曲率下同时触及内外壁，实车极易在弯道内卡滞或减速。'
      :sActive.maxLength>165.05
        ?`当前含辅助导轮整车总长 ${f(sActive.maxLength,1)} mm，已超过 165 mm 赛规车长上限。`
        :`当前最大导轮总宽 ${f(sActive.maxWidth,1)} mm，已超过常见的 105 mm 赛规上限。`;

    if(compareMode&&states.A&&states.B){
      if(compareView==='split'){
        updateStrip(states.A,'');
        updateStrip(states.B,'-b');
        drawScene(dom.svg,states.A,'A',{cameraStates:[states.A,states.B]});
        drawScene(dom.svgB,states.B,'B',{cameraStates:[states.A,states.B]});
      }else{
        const other=activeSlot==='A'?'B':'A';
        updateStrip(states[activeSlot],'');
        drawScene(dom.svg,states[activeSlot],activeSlot,{cameraStates:[states.A,states.B],ghostState:states[other],ghostSlot:other});
      }
      renderCompareResults(states.A,states.B);
    }else{
      const s=states.A;
      dom.summary.textContent=resultText(s);
      dom.cards.replaceChildren();
      for(const item of partItems(s)){
        const n=document.createElement('div');
        n.className='contact-item '+(item.touchingInner?'inner':item.touchingOuter?'on':'off');
        const name=document.createElement('span'),val=document.createElement('strong');
        name.textContent=item.name;val.textContent=item.text;
        n.append(name,val);dom.cards.appendChild(n);
      }
      updateStrip(s,'');
      drawScene(dom.svg,s,'A');
    }
  }

  function update(){
    const cfg=readConfig(),errors=M.validate(cfg);
    dom.error.hidden=!errors.length;
    if(errors.length){dom.error.textContent=errors[0]+'；画面保留上一次有效配置。';return;}
    slots[activeSlot]=M.clone(cfg);
    if(compareMode){
      const other=activeSlot==='A'?'B':'A';
      if(!slots[other]){
        slots[other]=M.clone(cfg);
        const p5=M.CURVE_PRESETS.find(p=>p.id==='lane-5');
        slots[other].curvature=p5?1/p5.radius:1/960;
      }
      if(dom.compareSameCar.checked){
        const keptCurvature=slots[other].curvature;
        slots[other]=M.clone(cfg);
        slots[other].curvature=keptCurvature;
      }else{
        slots[other].laneWidth=M.LANE_WIDTH;
        slots[other].turnDir=cfg.turnDir;
        slots[other].position=cfg.position;
      }
      states.A=M.solve(slots.A);
      states.B=M.solve(slots.B);
      last=states[activeSlot];
    }else{
      states.A=M.solve(slots.A);
      last=states.A;
    }
    renderAll();
  }

  function setActiveSlot(slot,shouldRender=true){
    if(slot===activeSlot)return;
    activeSlot=slot;hoverState=null;
    applyConfigToForm(slots[activeSlot]);
    if(shouldRender)update();
  }
  function toggleCompareMode(){
    stop();compareMode=!compareMode;hoverState=null;
    if(compareMode){
      const p1=M.CURVE_PRESETS.find(p=>p.id==='lane-1');
      const p5=M.CURVE_PRESETS.find(p=>p.id==='lane-5');
      if(!slots.B){
        slots.B=M.clone(slots.A);
        slots.A.curvature=p1?1/p1.radius:1/500;
        slots.B.curvature=p5?1/p5.radius:1/960;
      }else{
        slots.B.laneWidth=M.LANE_WIDTH;
        slots.B.turnDir=slots.A.turnDir;
        slots.B.position=slots.A.position;
      }
      activeSlot='A';
      applyConfigToForm(slots.A);
    }else{
      activeSlot='A';applyConfigToForm(slots.A);
    }
    cameraKey=null;update();
  }

  // Symmetric form mirror when editing an auxiliary roller manually
  $('aux-settings').addEventListener('input',e=>{
    if(!dom.auxSymmetric.checked)return;
    const card=e.target.closest('[data-aux]');
    if(!card)return;
    const field=e.target.getAttribute('data-field');
    const peer=document.querySelector(`[data-aux="${mirrorId(card.dataset.aux)}"]`);
    if(!peer)return;
    if(field==='x'&&Number.isFinite(e.target.valueAsNumber))peer.querySelector('[data-field="x"]').value=-e.target.valueAsNumber;
    else if(field==='y'||field==='diameter')peer.querySelector(`[data-field="${field}"]`).value=e.target.value;
  });
  $('aux-settings').addEventListener('change',e=>{
    if(!dom.auxSymmetric.checked)return;
    const card=e.target.closest('[data-aux]');
    if(!card)return;
    const field=e.target.getAttribute('data-field');
    const peer=document.querySelector(`[data-aux="${mirrorId(card.dataset.aux)}"]`);
    if(!peer)return;
    if(field==='enabled')peer.querySelector('[data-field="enabled"]').checked=e.target.checked;
    else if(field==='preset')peer.querySelector('[data-field="preset"]').value=e.target.value;
  });

  // --- Direct canvas drag with proximity auto-snap ---
  function slotForSvg(svg){
    if(compareMode&&compareView==='split')return svg===dom.svgB?'B':'A';
    return activeSlot;
  }
  function eventToSvg(svg,e){
    const rect=svg.getBoundingClientRect();
    const vb=(svg.getAttribute('viewBox')||'0 0 320 330').split(/\s+/).map(Number);
    const W=vb[2]||rect.width||320,H=vb[3]||rect.height||330;
    return {x:(e.clientX-rect.left)*(W/(rect.width||1)),y:(e.clientY-rect.top)*(H/(rect.height||1))};
  }
  function svgToWorld(pt,s,cam){
    const lx=cam.xmin+(pt.x-cam.left)/cam.scale;
    const ly=cam.ymax-(pt.y-cam.top)/cam.scale;
    return trackToWorld(lx,ly,s.centerline);
  }
  function setAuxInForm(id,vals,symmetric){
    const row=document.querySelector(`[data-aux="${id}"]`);
    row.querySelector('[data-field="x"]').value=vals.x;
    row.querySelector('[data-field="y"]').value=vals.y;
    if(symmetric){
      const peer=document.querySelector(`[data-aux="${mirrorId(id)}"]`);
      if(peer){
        peer.querySelector('[data-field="x"]').value=Number((-vals.x).toFixed(1));
        peer.querySelector('[data-field="y"]').value=vals.y;
      }
    }
  }
  function syncSelectionUI(){
    const cfg=slots[activeSlot];
    const sel=selectedAuxId&&cfg?.auxRollers?.find(a=>a.id===selectedAuxId&&a.enabled)||null;
    if(!sel)selectedAuxId=null;
    for(const card of document.querySelectorAll('[data-aux]')){
      card.classList.toggle('is-selected',card.dataset.aux===selectedAuxId);
    }
    if(!dragState&&!hoverState){
      dom.dragStatus.textContent=sel
        ?`已选中 ${sel.name}（x ${f(sel.x,1)} · y ${f(sel.y,1)} mm）· ↑↓←→ 微调`
        :'';
    }
  }
  function selectAux(id){
    selectedAuxId=id;
    syncSelectionUI();
    renderAll();
  }
  function bindCanvasDrag(svg){
    svg.addEventListener('pointerdown',e=>{
      if(e.pointerType==='mouse'&&e.button!==0)return;
      const slot=slotForSvg(svg),s=states[slot],cam=cameras[slot];
      if(!s||!cam)return;
      const pt=eventToSvg(svg,e),w=svgToWorld(pt,s,cam);
      const pick=M.pickDraggable(s,w.x,w.y,SNAP_GRAB_PX/cam.scale);
      if(!pick){
        if(selectedAuxId){selectedAuxId=null;syncSelectionUI();renderAll();}
        if(compareMode&&compareView==='split'&&slot!==activeSlot)setActiveSlot(slot);
        return;
      }
      e.preventDefault();stop();
      if(compareMode&&slot!==activeSlot)setActiveSlot(slot,false);
      selectedAuxId=pick.id;
      syncSelectionUI();
      try{svg.focus({preventScroll:true});}catch(_){}
      const cur=slots[slot].auxRollers.find(a=>a.id===pick.id);
      dragState={svg,slot,pointerId:e.pointerId,target:pick,startSvg:pt,startYaw:s.pose.yaw,startCamera:{...cam},startLocal:{x:cur.x,y:cur.y},snaps:[]};
      hoverState=null;svg.style.cursor='grabbing';
      try{svg.setPointerCapture(e.pointerId);}catch(_){}
      dom.dragStatus.textContent=`正在拖动：${pick.name}${pick.snapped?'（已自动吸附）':''}`;
      renderAll();
    });
    svg.addEventListener('pointermove',e=>{
      if(dragState){
        if(dragState.svg!==svg)return;
        const pt=eventToSvg(svg,e);
        const dlx=(pt.x-dragState.startSvg.x)/dragState.startCamera.scale;
        const dly=-(pt.y-dragState.startSvg.y)/dragState.startCamera.scale;
        const delta=M.worldToBodyDelta(dlx,dly,dragState.startYaw);
        const raw={x:dragState.startLocal.x+delta.dx,y:dragState.startLocal.y+delta.dy};
        const snapped=M.snapDragValue(dragState.target.id,raw,slots[dragState.slot]);
        dragState.snaps=snapped.snaps;
        setAuxInForm(dragState.target.id,snapped,slots[dragState.slot].auxSymmetric);
        dom.dragStatus.textContent=`拖动 ${dragState.target.name}：x ${f(snapped.x,1)} · y ${f(snapped.y,1)} mm${snapped.snaps.length?' · '+snapped.snaps.join(' / '):''}`;
        update();
        return;
      }
      const slot=slotForSvg(svg),s=states[slot],cam=cameras[slot];
      if(!s||!cam)return;
      const pt=eventToSvg(svg,e),w=svgToWorld(pt,s,cam);
      const pick=M.pickDraggable(s,w.x,w.y,SNAP_GRAB_PX/cam.scale);
      if(pick){
        svg.style.cursor='grab';
        hoverState={svg,slot,target:pick,pointerSvg:pt};
        dom.dragStatus.textContent=`可拖动：${pick.name}${pick.snapped?'（附近自动吸附）':''}`;
        renderAll();
      }else if(hoverState&&hoverState.svg===svg){
        svg.style.cursor='';hoverState=null;dom.dragStatus.textContent='';renderAll();
      }
    });
    function endDrag(e){
      if(!dragState||dragState.svg!==svg)return;
      try{svg.releasePointerCapture(e.pointerId);}catch(_){}
      dragState=null;svg.style.cursor='';cameraKey=null;syncSelectionUI();update();
    }
    svg.addEventListener('pointerup',endDrag);
    svg.addEventListener('pointercancel',endDrag);
    svg.addEventListener('pointerleave',()=>{
      if(!dragState&&hoverState&&hoverState.svg===svg){hoverState=null;svg.style.cursor='';syncSelectionUI();renderAll();}
    });
  }
  bindCanvasDrag(dom.svg);
  bindCanvasDrag(dom.svgB);

  // Clicking an auxiliary card in sidebar selects it; Arrow keys nudge the selected auxiliary roller
  $('aux-settings').addEventListener('click',e=>{
    const card=e.target.closest('[data-aux]');
    if(!card)return;
    const a=slots[activeSlot]?.auxRollers?.find(x=>x.id===card.dataset.aux);
    if(a&&a.enabled)selectAux(a.id);
  });
  document.addEventListener('keydown',e=>{
    if(!selectedAuxId)return;
    const tag=e.target&&e.target.tagName;
    if(tag==='INPUT'||tag==='SELECT'||tag==='TEXTAREA')return;
    if(e.key==='Escape'){selectAux(null);return;}
    const step=e.shiftKey?1.0:(e.altKey?0.1:0.2);
    let dx=0,dy=0;
    if(e.key==='ArrowLeft')dx=-step;
    else if(e.key==='ArrowRight')dx=step;
    else if(e.key==='ArrowUp')dy=step;
    else if(e.key==='ArrowDown')dy=-step;
    else return;
    e.preventDefault();
    stop();
    const curCfg=slots[activeSlot];
    const next=M.nudgeAux(selectedAuxId,dx,dy,curCfg);
    if(!next)return;
    setAuxInForm(selectedAuxId,next,curCfg.auxSymmetric);
    update();
    syncSelectionUI();
  });

  function stop(){if(animation!==null)cancelAnimationFrame(animation);animation=null;previousTime=null;dom.play.textContent='过弯演示';dom.play.setAttribute('aria-pressed','false');dom.svg.classList.remove('is-playing');dom.svgB.classList.remove('is-playing');}
  function tick(time){if(previousTime!==null){const delta=Math.min(time-previousTime,80)/1000;dom.position.value=Math.min(1.6,Number(dom.position.value)+delta*0.45);update();}previousTime=time;if(Number(dom.position.value)>=1.6){stop();return;}animation=requestAnimationFrame(tick);}
  dom.play.addEventListener('click',()=>{if(animation!==null){stop();return;}if(Number(dom.position.value)>=1.6)dom.position.value=-1.2;dom.play.textContent='暂停演示';dom.play.setAttribute('aria-pressed','true');dom.svg.classList.add('is-playing');dom.svgB.classList.add('is-playing');previousTime=null;animation=requestAnimationFrame(tick);});

  dom.form.addEventListener('submit',e=>e.preventDefault());
  dom.form.addEventListener('input',()=>{stop();cancelAnimationFrame(raf);raf=requestAnimationFrame(update);});
  dom.form.addEventListener('change',()=>{stop();cancelAnimationFrame(raf);update();});
  dom.position.addEventListener('input',()=>{stop();cancelAnimationFrame(raf);raf=requestAnimationFrame(update);});
  $('curvature-slider').addEventListener('input',()=>{stop();syncCurvature('slider');update();});
  $('curvature-input').addEventListener('input',()=>syncCurvature('number'));
  $('curvature-input').addEventListener('change',()=>{syncCurvature('number');update();});
  for(const [id,delta]of [['curvature-minus',-0.0001],['curvature-plus',0.0001]])$(id).addEventListener('click',()=>{stop();$('curvature-input').value=f(Math.max(0,Math.min(0.008,($('curvature-input').valueAsNumber||0)+delta)),8);syncCurvature('number');update();});
  $('curve-presets').addEventListener('click',e=>{
    const btn=e.target.closest('.preset-btn');if(!btn)return;
    stop();const r=Number(btn.dataset.radius);
    $('curvature-input').value=Number.isFinite(r)?f(1/r,8):'0';
    syncCurvature('number');update();
  });
  dom.turnLeft.addEventListener('click',()=>{stop();dom.turnLeft.classList.add('is-active');dom.turnRight.classList.remove('is-active');update();});
  dom.turnRight.addEventListener('click',()=>{stop();dom.turnRight.classList.add('is-active');dom.turnLeft.classList.remove('is-active');update();});
  $('reset').addEventListener('click',()=>{stop();setDefaults();});
  dom.compareToggle.addEventListener('click',toggleCompareMode);
  function applyLaneSelect(slot,presetId){
    const p=M.CURVE_PRESETS.find(x=>x.id===presetId);
    if(!p||!slots[slot])return;
    stop();
    slots[slot].curvature=Number.isFinite(p.radius)?1/p.radius:0;
    if(slot===activeSlot)applyConfigToForm(slots[slot]);
    cameraKey=null;
    update();
  }
  dom.laneSelectA.addEventListener('change',e=>applyLaneSelect('A',e.target.value));
  dom.laneSelectB.addEventListener('change',e=>applyLaneSelect('B',e.target.value));
  dom.compareSameCar.addEventListener('change',()=>{cameraKey=null;update();});
  dom.figureA.addEventListener('click',()=>{if(compareMode&&compareView==='split'&&activeSlot!=='A'){stop();setActiveSlot('A');}});
  dom.figureB.addEventListener('click',()=>{if(compareMode&&compareView==='split'&&activeSlot!=='B'){stop();setActiveSlot('B');}});
  dom.viewBtnSplit.addEventListener('click',()=>{compareView='split';hoverState=null;cameraKey=null;renderAll();});
  dom.viewBtnOverlay.addEventListener('click',()=>{compareView='overlay';hoverState=null;cameraKey=null;renderAll();});
  dom.compareSwap.addEventListener('click',()=>{if(!compareMode)return;const tmp=slots.A;slots.A=slots.B;slots.B=tmp;applyConfigToForm(slots[activeSlot]);cameraKey=null;update();});
  $('export').addEventListener('click',()=>{
    if(!last)return;
    const targetSvg=compareMode&&compareView==='split'&&activeSlot==='B'?dom.svgB:dom.svg;
    const svg=targetSvg.cloneNode(true);svg.setAttribute('xmlns',ns);const rect=targetSvg.getBoundingClientRect();
    svg.setAttribute('width',Math.round(rect.width));svg.setAttribute('height',Math.round(rect.height));
    svg.setAttribute('style','font-family:Arial,Microsoft YaHei,sans-serif;background:#fff');
    const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'});
    const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='roller-corner-contact.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });

  const ro=new ResizeObserver(()=>{cancelAnimationFrame(resize);resize=requestAnimationFrame(()=>{if(last)renderAll();});});
  ro.observe(dom.svg);
  ro.observe(dom.svgB);

  window.getCornerSimulation=()=>last?M.clone({cfg:last.cfg,pose:last.pose,rollers:last.rollers,outerContacts:last.outerContacts,innerContacts:last.innerContacts,minInnerGap:last.minInnerGap,maxWidth:last.maxWidth,compareMode,activeSlot,compareView}):null;
  setDefaults();
})();
