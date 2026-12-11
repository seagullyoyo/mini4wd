(function(){
  'use strict';
  const M=window.RampSim,ns='http://www.w3.org/2000/svg';
  const $=id=>document.getElementById(id);
  const dom={
    form:$('settings'),svg:$('scene'),svgB:$('scene-b'),
    figureGrid:$('figure-grid'),figureA:$('figure-a'),figureB:$('figure-b'),
    slotHeadA:$('slot-head-a'),slotTagA:$('slot-tag-a'),slotTagB:$('slot-tag-b'),
    slotDataA:$('slot-data-a'),slotDataB:$('slot-data-b'),
    slotSummaryA:$('slot-summary-a'),slotSummaryB:$('slot-summary-b'),
    slotPartsA:$('slot-parts-a'),slotPartsB:$('slot-parts-b'),
    cards:$('contacts'),summary:$('summary'),compareResults:$('compare-results'),
    compareToggle:$('compare-toggle'),compareBar:$('compare-bar'),compareDiff:$('compare-diff'),
    kindBtnCars:$('kind-btn-cars'),kindBtnRamps:$('kind-btn-ramps'),
    slotBtnA:$('slot-btn-a'),slotBtnB:$('slot-btn-b'),
    slotBtnLabelA:$('slot-btn-label-a'),slotBtnLabelB:$('slot-btn-label-b'),
    slotTitleA:$('slot-title-a'),slotTitleB:$('slot-title-b'),
    viewBtnSplit:$('view-btn-split'),viewBtnOverlay:$('view-btn-overlay'),
    compareCopy:$('compare-copy'),compareSwap:$('compare-swap'),
    suggestBtn:$('suggest-btn'),suggestCard:$('suggest-card'),
    blueprintModal:$('blueprint-modal'),blueprintTitle:$('blueprint-title'),blueprintTabs:$('blueprint-tabs'),
    blueprintSvg:$('blueprint-svg'),blueprintFoot:$('blueprint-foot'),blueprintExport:$('blueprint-export'),blueprintClose:$('blueprint-close'),
    loupe:$('scene-loupe'),loupeSvg:$('scene-loupe-svg'),
    dragStatus:$('drag-status'),error:$('validation'),position:$('position'),play:$('play'),playSpeed:$('play-speed')
  };
  const SNAP_GRAB_PX=36,BASE_PLAY_SPEED=0.5,LOUPE_SIZE=220,LOUPE_ZOOM=2.8;
  let slots={A:M.clone(M.DEFAULTS),B:null};
  let states={A:null,B:null};
  let cameras={A:null,B:null};
  let activeSlot='A',compareMode=false,compareKind='cars',compareView='split',playSpeed=1,suggestionState=null;
  let last=null,raf=0,animation=null,previousTime=null,resize=null,cameraKey=null,camera=null;
  let dragState=null,hoverState=null,loupeState=null;
  const f=(v,n=2)=>Number(v).toFixed(n),degrees=r=>r*180/Math.PI,clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  function copyVehicleSetup(src,dst){
    dst.wheelDiameter=src.wheelDiameter;
    dst.wheelbase=src.wheelbase;
    dst.frameDrop=src.frameDrop;
    dst.mounts=M.clone(src.mounts);
    dst.frogs=M.clone(src.frogs);
    dst.brakes=M.clone(src.brakes);
  }
  function slotPrefix(){return compareKind==='ramps'?'坡道':'车况';}

  const tipBadge=(label,text,cls='')=>`<span class="tip ${cls}"><span class="tip-dot" tabindex="0" aria-label="${label}">?</span><span class="tip-pop">${text}</span></span>`;
  $('obstacle-options').innerHTML=M.OBSTACLES.map(o=>`<label class="obstacle-option" title="${o.desc}"><input type="radio" name="terrain-mode" value="${o.id}" ${o.id===M.DEFAULTS.terrainId?'checked':''}><span>${o.name}</span></label>`).join('');
  function frogMarkup(g){const isFront=M.trayIdForFrog(g.id)==='front',trayName=isFront?'前托板':'后托板',axleName=isFront?'前轴':'后轴';return `<section class="frog-panel" data-frog="${g.id}"><div class="frog-head"><label class="toggle"><input type="checkbox" data-field="enabled" ${g.enabled?'checked':''}><span>${g.name}</span></label>${tipBadge(g.name+'安装说明',`高度始终与${trayName}齐平`,'tip-right')}</div><div class="frog-fields"><label class="axle-dist">圆心距${axleName}水平距离 <span>mm</span><input aria-label="${g.name}圆心距${axleName}水平距离" type="number" data-field="axleDist" value="${g.axleDist}" min="-80" max="200" step="0.1"></label><label class="size">直径 <select aria-label="${g.name}直径规格" data-field="preset"><option value="8">830 · 8 mm</option><option value="6">620 · 6 mm</option><option value="5">520 · 5 mm</option><option value="custom">自定义</option></select></label><label class="custom" hidden>自定义 <span>mm</span><input aria-label="${g.name}自定义直径" type="number" data-field="diameter" min="1" max="60" step="0.1" value="${g.diameter}"></label></div></section>`;}
  $('frog-settings').innerHTML=M.DEFAULTS.frogs.map(frogMarkup).join('');
  $('mount-settings').innerHTML=M.DEFAULTS.mounts.map(m=>`<section class="mount-panel" data-mount="${m.id}"><div class="frog-head"><strong>${m.name}</strong>${tipBadge(m.name+'规格说明','托板厚 1.5 mm；长度按外边缘到最近车轴中心计算','tip-right')}</div><div class="brake-grid"><label>${m.name}抬高 <span>mm</span><input aria-label="${m.name}抬高" data-field="lift" type="number" min="-20" max="40" step=".5" value="${m.lift}"></label><label>${m.name}长度 <span>mm</span><input aria-label="${m.name}长度" data-field="length" type="number" min="4" max="120" step=".5" value="${m.length}"></label></div></section>`).join('');
  function brakeMarkup(b){const front=b.id==='front';const edgeLabel=front?'前沿距前托板最前边':'后沿距尾托板最后边';return `<section class="brake-panel" data-brake="${b.id}"><div class="frog-head"><label class="toggle"><input type="checkbox" data-field="enabled"><span>${b.name}</span></label>${tipBadge(b.name+'截面说明',`${front?'前薄 · 后厚':'前厚 · 后薄'}；上表面紧贴托板下表面，不可超出托板或与主轮干涉`,'tip-right')}</div><div class="brake-fields" hidden><div class="brake-profile"><svg viewBox="0 0 110 35" role="img" aria-label="${b.name}截面"><rect x="8" y="2" width="94" height="5" fill="#b83e7c"></rect><polygon points="${front?'8,7 102,7 102,11 8,24':'8,7 102,7 102,24 8,11'}" fill="#61516c"></polygon><text x="8" y="34" font-size="8" fill="#6b8187">车尾</text><text x="84" y="34" font-size="8" fill="#6b8187">车头</text></svg></div><div class="brake-grid"><label>厚端厚度<select aria-label="${b.name}厚端厚度" data-field="thickness"><option value="1">1 mm</option><option value="2" selected>2 mm</option><option value="3">3 mm</option></select></label><label>薄端 <span>mm</span><input aria-label="${b.name}薄端厚度" data-field="thin" type="number" min="0" max="3" step=".1" value=".3"></label><label>${edgeLabel} <span>mm</span><input aria-label="${b.name}${edgeLabel}" data-field="edgeDist" type="number" min="0" max="60" step=".1" value="0"></label><label>海绵长度 <span>mm</span><input aria-label="${b.name}长度" data-field="length" type="number" min="1" max="40" step=".5" value="14"></label></div><p class="brake-coordinate" data-position></p></div></section>`;}
  $('brake-settings').innerHTML=M.DEFAULTS.brakes.map(brakeMarkup).join('');

  function selectedTerrainId(){
    const checked=document.querySelector('input[name="terrain-mode"]:checked');
    return checked?checked.value:'curve';
  }
  function activePlayRange(slot=activeSlot){
    if(compareMode&&compareKind==='ramps'&&slots.A&&slots.B){
      return M.comparePlayRanges(slots.A,slots.B)[slot];
    }
    return M.playRange(slots[slot]||M.DEFAULTS);
  }
  function syncPositionSliderBounds(cfg){
    const range=compareMode&&compareKind==='ramps'&&slots.A&&slots.B
      ?M.comparePlayRanges(slots.A,slots.B)[activeSlot]
      :M.playRange(cfg);
    dom.position.min=String(range.min);
    dom.position.max=String(range.max);
    return range;
  }
  function syncTerrainUI(terrainId,resetPos=false){
    const obs=M.obstacleFor({terrainId});
    const radio=document.querySelector(`input[name="terrain-mode"][value="${obs.id}"]`);
    if(radio)radio.checked=true;
    const isCurve=obs.id==='curve';
    $('curvature-panel').hidden=!isCurve;
    $('obstacle-desc').hidden=isCurve||!obs.desc;
    $('obstacle-desc').textContent=isCurve?'':`${obs.name}：${obs.desc}`;
    const baseCfg=(slots&&slots[activeSlot])||M.DEFAULTS;
    const range=syncPositionSliderBounds({...baseCfg,terrainId:obs.id});
    if(resetPos){
      const defPos=obs.defaultPosition??range.min;
      dom.position.value=String(Math.max(range.min,Math.min(range.max,defPos)));
    }else{
      const cur=dom.position.valueAsNumber;
      if(!Number.isFinite(cur)||cur<range.min||cur>range.max)dom.position.value=String(Math.max(range.min,Math.min(range.max,obs.defaultPosition??range.min)));
    }
  }
  function syncCurvature(source){
    const n=$('curvature-input'),slider=$('curvature-slider');
    if(source==='slider')n.value=slider.value;
    const value=n.valueAsNumber;
    if(Number.isFinite(value)&&value>=0){slider.max=String(Math.max(.012,value));slider.value=String(value);}
  }
  function applyConfigToForm(cfg){
    syncTerrainUI(cfg.terrainId||'curve',false);
    $('wheel').value=cfg.wheelDiameter;$('wheelbase').value=cfg.wheelbase;$('drop').value=cfg.frameDrop;
    dom.position.value=cfg.position;
    $('curvature-input').value=f(cfg.curvature,8);$('curvature-slider').max=String(Math.max(.012,cfg.curvature));syncCurvature('number');
    for(const m of cfg.mounts||M.DEFAULTS.mounts){
      const row=document.querySelector(`[data-mount="${m.id}"]`);
      row.querySelector('[data-field="lift"]').value=m.lift;
      row.querySelector('[data-field="length"]').value=m.length;
    }
    for(const g of cfg.frogs){
      const row=document.querySelector(`[data-frog="${g.id}"]`);
      for(const k of ['axleDist','diameter','preset'])row.querySelector(`[data-field="${k}"]`).value=g[k];
      row.querySelector('[data-field="enabled"]').checked=g.enabled;
    }
    for(const b of cfg.brakes||M.DEFAULTS.brakes){
      const row=document.querySelector(`[data-brake="${b.id}"]`);
      for(const k of ['thickness','thin','length'])row.querySelector(`[data-field="${k}"]`).value=b[k];
      row.querySelector('[data-field="edgeDist"]').value=Math.max(0,Math.round(M.brakeEdgeDist(b,cfg)*10)/10);
      row.querySelector('[data-field="enabled"]').checked=b.enabled;
    }
  }
  function setDefaults(){
    const base=M.clone(M.DEFAULTS);
    if(compareMode){
      base.terrainId=slots[activeSlot]?.terrainId??M.DEFAULTS.terrainId;
      base.curvature=slots[activeSlot]?.curvature??M.DEFAULTS.curvature;
      base.position=slots[activeSlot]?.position??0;
      slots[activeSlot]=base;
      applyConfigToForm(base);
    }else{
      slots.A=base;
      applyConfigToForm(base);
    }
    update();
  }
  function readConfig(){
    const terrainId=selectedTerrainId();
    const cfg={terrainId,wheelDiameter:$('wheel').valueAsNumber,wheelbase:$('wheelbase').valueAsNumber,frameDrop:$('drop').valueAsNumber,curvature:$('curvature-input').valueAsNumber,position:dom.position.valueAsNumber,mounts:[],frogs:[],brakes:[]};
    for(const m of M.DEFAULTS.mounts){const row=document.querySelector(`[data-mount="${m.id}"]`);cfg.mounts.push({id:m.id,name:m.name,lift:row.querySelector('[data-field="lift"]').valueAsNumber,length:row.querySelector('[data-field="length"]').valueAsNumber});}
    const currentTrays=M.trays(cfg);
    for(const base of M.DEFAULTS.frogs){const row=document.querySelector(`[data-frog="${base.id}"]`),q=k=>row.querySelector(`[data-field="${k}"]`);const enabled=q('enabled').checked,preset=q('preset').value;
      row.classList.toggle('disabled',!enabled);row.querySelector('.custom').hidden=preset!=='custom';
      for(const el of row.querySelectorAll('.frog-fields input,.frog-fields select')){
        el.disabled=!enabled;
      }
      const diameter=preset==='custom'?q('diameter').valueAsNumber:Number(preset);
      const fb=M.frogAxleDistBounds(base.id,diameter,cfg);
      if(fb.valid){
        q('axleDist').min=String(Math.ceil(fb.min*10)/10);
        q('axleDist').max=String(Math.floor(fb.max*10)/10);
      }
      cfg.frogs.push({id:base.id,name:base.name,enabled,axleDist:q('axleDist').valueAsNumber,diameter,preset});
    }
    for(const base of M.DEFAULTS.brakes){const row=document.querySelector(`[data-brake="${base.id}"]`),q=k=>row.querySelector(`[data-field="${k}"]`);const enabled=q('enabled').checked;row.querySelector('.brake-fields').hidden=!enabled;
      for(const el of row.querySelectorAll('.brake-fields input,.brake-fields select'))el.disabled=!enabled;
      const lenVal=q('length').valueAsNumber,edgeVal=q('edgeDist').valueAsNumber;
      const dxVal=M.brakeDxFromEdgeDist(base.id,edgeVal,lenVal,cfg);
      const b={id:base.id,name:base.name,enabled,thickness:Number(q('thickness').value),thin:q('thin').valueAsNumber,dx:dxVal,length:lenVal};cfg.brakes.push(b);
      const eb=M.brakeEdgeDistBounds(base.id,b.length,cfg),t=eb.tray;
      q('length').min='1';q('length').max=String(Math.max(1,Math.floor(eb.span*10)/10));
      if(eb.valid){q('edgeDist').min=String(Math.ceil(eb.minEdge*10)/10);q('edgeDist').max=String(Math.floor(eb.maxEdge*10)/10);}
      const actualEdge=Math.max(0,M.brakeEdgeDist(b,cfg)),z=t.z-t.thickness/2;
      const rWheel=(cfg.wheelDiameter||M.DEFAULTS.wheelDiameter)/2;
      const trayGap=rWheel+z,spongeGap=trayGap-b.thickness;
      const edgeName=base.id==='front'?'前沿距前托板最前边':'后沿距尾托板最后边';
      row.querySelector('[data-position]').textContent=`${edgeName} ${f(actualEdge,1)} mm · 托板底离地 ${f(trayGap,2)} mm · 海绵平地离地 ${f(spongeGap,2)} mm`;
    }
    return cfg;
  }

  function element(svg,tag,attrs={},parent=svg){const node=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))node.setAttribute(k,v);parent.appendChild(node);return node;}
  function label(svg,x,y,text,attrs={}){const n=element(svg,'text',{x,y,fill:'#5a7076','font-size':12,'text-anchor':'middle',...attrs});n.textContent=text;return n;}
  function worldExtent(state){return state.wheels.flatMap(w=>[{x:w.cx-w.r,z:w.cz-w.r},{x:w.cx+w.r,z:w.cz+w.r}]).concat(state.segments.flatMap(b=>[b.wa,b.wb]),state.polygons.flatMap(b=>b.worldVertices));}
  function fixedCamera(stateList,W,H){
    if(dragState)return dragState.startCamera;
    const stripped=stateList.map(s=>{const c={...s.cfg};delete c.position;return c;});
    const key=JSON.stringify([stripped,W,H]);
    if(key===cameraKey)return camera;
    const points=[];
    let maxL=0;
    for(const s of stateList){
      maxL=Math.max(maxL,s.cfg.wheelbase);
      const range=M.positionRange(s.cfg);
      for(let i=0;i<=24;i++){
        const station=range.min+(range.max-range.min)*i/24,st=M.solve({...s.cfg,position:Math.min(range.max,station)});
        if(!st.errors.length)points.push(...worldExtent(st).map(p=>({x:p.x-st.pose.x,z:p.z-st.pose.z})));
      }
    }
    const L=maxL||80;
    const halfWidth=Math.max(...points.map(p=>Math.abs(p.x)))+.22*L,xmin=-halfWidth,xmax=halfWidth;
    const zmin=Math.min(-.35*L,Math.min(...points.map(p=>p.z))-.18*L),zmax=Math.max(.45*L,Math.max(...points.map(p=>p.z))+.15*L),pad={l:26,r:26,t:52,b:40};
    const scale=Math.min((W-pad.l-pad.r)/(xmax-xmin),(H-pad.t-pad.b)/(zmax-zmin));
    camera={xmin,xmax,zmin,zmax,scale,left:(W-(xmax-xmin)*scale)/2,top:pad.t+Math.max(0,(H-pad.t-pad.b-(zmax-zmin)*scale)/2)};
    cameraKey=key;
    return camera;
  }

  function drawVehicle(svg,s,P,scale,W,opts={}){
    const ghost=Boolean(opts.ghost);
    const g=element(svg,'g',ghost?{opacity:'0.45','data-layer':'ghost-vehicle'}:{'data-layer':'vehicle'});
    const ghostColor=opts.ghostSlot==='B'?'#7d4399':'#246e92';
    const line=(a,b,attrs={})=>element(svg,'line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#82949a','stroke-width':1.5,...attrs},g);
    for(const b of s.segments){
      let color=ghost?ghostColor:(b.type==='arm'?'#66818c':b.type==='bracket'||b.type==='trayMount'?'#294855':'#81949c');
      if(!ghost&&b.touching)color='#138361';
      const attrs={stroke:color,'stroke-width':Math.max(b.type==='frame'?1.6:2,b.r*2*scale),'stroke-linecap':'round','data-part':b.id};
      if(ghost)attrs['stroke-dasharray']='4 3';
      line(P(b.wa.x,b.wa.z),P(b.wb.x,b.wb.z),attrs);
    }
    for(const type of ['brake','tray'])for(const b of s.polygons.filter(p=>p.type===type)){
      const points=b.worldVertices.map(v=>{const p=P(v.x,v.z);return `${p.x},${p.y}`;}).join(' ');
      const fill=ghost?(type==='tray'?'rgba(184,62,124,.35)':'rgba(125,67,153,.45)'):(type==='tray'?'#b83e7c':'#61516c');
      const stroke=ghost?ghostColor:(b.touching?'#138361':type==='tray'?'#a42c6b':'#4c3d55');
      if(!ghost&&opts.defs){
        const pClipId=`poly-clip-${opts.slot||'A'}-${b.id}`;
        const pClip=element(svg,'clipPath',{id:pClipId},opts.defs);
        element(svg,'polygon',{points},pClip);
        element(svg,'polygon',{points,fill,stroke:'none','data-part':b.id,'aria-label':b.name},g);
        element(svg,'polygon',{points,fill:'none',stroke,'stroke-width':b.touching?2.6:1.4,'clip-path':`url(#${pClipId})`,'data-inner-stroke':'true'},g);
      }else{
        const attrs={points,fill,stroke,'stroke-width':b.touching?2:1,'data-part':b.id,'aria-label':b.name};
        if(ghost)attrs['stroke-dasharray']='3 2';
        element(svg,'polygon',attrs,g);
      }
      if(!ghost&&type==='brake'){const q=P(b.closest.contact.x,b.closest.contact.z),edge=P(b.closest.x,b.closest.z);if(!b.touching&&b.gap*scale>2)line(edge,q,{stroke:'#84618f','stroke-width':1,'stroke-dasharray':'3 3'});}
    }
    for(const w of s.wheels){
      const p=P(w.cx,w.cz),r=w.r*scale,strokeW=ghost?1.8:2.1,drawR=Math.max(1,r-strokeW/2);
      const color=ghost?ghostColor:(w.kind==='frog'?'#246e92':w.touching?'#138361':'#c17a37');
      const circleAttrs={cx:p.x,cy:p.y,r:drawR,fill:ghost?'none':(w.kind==='frog'?'#246e92':'#fcfdfd'),stroke:color,'stroke-width':strokeW,'data-wheel':w.id};
      if(ghost)circleAttrs['stroke-dasharray']='4 3';
      element(svg,'circle',circleAttrs,g);
      if(!ghost){
        if(w.kind==='frog')element(svg,'circle',{cx:p.x,cy:p.y,r:r*.34,fill:'#8cb5c7',stroke:'none'},g);
        else element(svg,'circle',{cx:p.x,cy:p.y,r:Math.min(5,r*.20),fill:'none',stroke:'#b8c8cc','stroke-width':1.2},g);
      }
      const q=P(w.contact.x,w.contact.z);
      if(w.touching)element(svg,'circle',{cx:q.x,cy:q.y,r:ghost?3.5:4.1,fill:ghost?'#fff':'#138361',stroke:ghost?ghostColor:'#fff','stroke-width':ghost?1.8:1.2,'data-contact-dot':'true'},g);
      else if(!ghost&&w.gap*scale>2){const edge=P(w.cx-w.contact.nx*w.r,w.cz-w.contact.nz*w.r);line(edge,q,{stroke:'#c17a37','stroke-width':1.4,'stroke-dasharray':'3 3'});for(const v of [edge,q])line({x:v.x-3,y:v.y},{x:v.x+3,y:v.y},{stroke:'#c17a37','stroke-width':1});}
    }
    if(!ghost){
      const names=s.wheels.map(w=>({w,p:P(w.cx,w.cz)})).sort((a,b)=>a.p.x-b.p.x);let lastX=-Infinity,lastY=0;
      for(const {w,p}of names){let y=p.y-w.r*scale-12;if(p.x-lastX<78&&Math.abs(y-lastY)<25)y=lastY-25;y=Math.max(49,y);const x=Math.max(40,Math.min(W-40,p.x));
        label(svg,x,y,w.name,{'font-size':W<500?11:12,fill:w.kind==='frog'?'#246e92':'#596f77'});lastX=p.x;lastY=y;
      }
      for(const b of s.bodyContacts){const q=P(b.closest.contact.x,b.closest.contact.z);element(svg,'circle',{cx:q.x,cy:q.y,r:4.5,fill:'#138361',stroke:'#fff','stroke-width':1.2,'data-contact-dot':'true'},g);}
    }
  }

  function drawInteractionOverlay(svg,s,P,scale,W,slot){
    const activeDrag=dragState&&dragState.svg===svg?dragState:null;
    const activeHover=!activeDrag&&hoverState&&hoverState.svg===svg?hoverState:null;
    const item=activeDrag||activeHover;
    if(!item)return;
    const t=item.target;
    let center=null,rPx=14,polyPts=null;
    if(t.kind==='frog'){
      const w=s.wheels.find(x=>x.kind==='frog'&&x.id===t.id);
      if(!w)return;
      center=P(w.cx,w.cz);rPx=Math.max(10,w.r*scale+6);
    }else{
      const p=s.polygons.find(x=>x.type==='brake'&&x.side===t.id);
      if(!p)return;
      polyPts=p.worldVertices.map(v=>P(v.x,v.z));
      center={x:polyPts.reduce((a,v)=>a+v.x,0)/polyPts.length,y:polyPts.reduce((a,v)=>a+v.y,0)/polyPts.length};
    }
    const g=element(svg,'g',{'data-layer':'drag-overlay','pointer-events':'none'});
    const color=activeDrag?'#138361':'#246e92';
    if(polyPts){
      const pts=polyPts.map(v=>`${v.x},${v.y}`).join(' ');
      element(svg,'polygon',{points:pts,fill:'rgba(36,110,146,.12)',stroke:color,'stroke-width':2.4,'stroke-dasharray':activeDrag?'none':'4 3'},g);
      element(svg,'circle',{cx:center.x,cy:center.y,r:4,fill:color,stroke:'#fff','stroke-width':1.4},g);
    }else{
      element(svg,'circle',{cx:center.x,cy:center.y,r:rPx,fill:'rgba(36,110,146,.10)',stroke:color,'stroke-width':2,'stroke-dasharray':activeDrag?'none':'4 3'},g);
    }
    if(activeHover&&t.snapped&&activeHover.pointerSvg){
      element(svg,'line',{x1:activeHover.pointerSvg.x,y1:activeHover.pointerSvg.y,x2:center.x,y2:center.y,stroke:'#246e92','stroke-width':1.2,'stroke-dasharray':'2 3',opacity:'0.7'},g);
    }
    let badgeText='';
    if(activeDrag){
      if(t.kind==='frog'){
        const fg=s.cfg.frogs.find(x=>x.id===t.id);
        badgeText=`${t.name}  距${t.id==='front'?'前':'后'}轴 ${f(fg.axleDist,1)} mm`;
      }else{
        const br=s.cfg.brakes.find(x=>x.id===t.id);
        const ed=Math.max(0,M.brakeEdgeDist(br,s.cfg));
        badgeText=`${t.name}  ${t.id==='front'?'距前边':'距尾边'} ${f(ed,1)} mm`;
      }
      if(activeDrag.snaps.length)badgeText+=` · ${activeDrag.snaps.join(' / ')}`;
    }else{
      badgeText=`拖动${t.name}${t.snapped?'（已吸附）':''}`;
    }
    const pillW=Math.max(110,badgeText.length*7.4+18);
    const pillX=Math.max(10,Math.min(W-pillW-10,center.x-pillW/2));
    const pillY=Math.max(36,center.y-(polyPts?28:rPx+28));
    element(svg,'rect',{x:pillX,y:pillY,width:pillW,height:22,rx:5,fill:activeDrag?'#163d47':'rgba(32,56,63,.88)'},g);
    label(svg,pillX+pillW/2,pillY+15,badgeText,{'font-size':11,fill:'#fff'});
  }

  function drawScene(svg,s,slot,opts={}){
    const rect=svg.getBoundingClientRect(),W=Math.max(320,rect.width),H=Math.max(330,rect.height);
    svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.replaceChildren();
    const desc=element(svg,'desc');desc.textContent=resultText(s);
    const camStates=opts.cameraStates||[s];
    const cam=fixedCamera(camStates,W,H);
    cameras[slot]=cam;
    const {xmin,xmax,zmin,zmax,scale,left,top}=cam;
    svg.setAttribute('data-mm-scale',scale);svg.setAttribute('data-camera-x',xmin);
    const P=(x,z)=>({x:left+(x-s.pose.x-xmin)*scale,y:top+(zmax-(z-s.pose.z))*scale});
    const line=(a,b,attrs={},parent=svg)=>element(svg,'line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#82949a','stroke-width':1.5,...attrs},parent);
    const defs=element(svg,'defs'),clipId=`terrain-clip-${slot}`,clip=element(svg,'clipPath',{id:clipId},defs);
    element(svg,'rect',{x:26,y:44,width:W-52,height:H-75},clip);
    const terrainGroup=element(svg,'g',{'clip-path':`url(#${clipId})`,'data-layer':'moving-terrain'});
    const worldMin=s.pose.x+xmin,worldMax=s.pose.x+xmax;
    const path=[];for(let i=0;i<=400;i++){const x=worldMin+(worldMax-worldMin)*i/400,p=P(x,M.ground(x,s.terrain));path.push(`${i?'L':'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`);}
    const lo=P(worldMin,s.pose.z+zmin),hi=P(worldMax,s.pose.z+zmin);
    const fillPathD=path.join(' ')+` L${hi.x},${hi.y} L${lo.x},${lo.y} Z`;
    const surfClipId=`terrain-surface-clip-${slot}`,surfClip=element(svg,'clipPath',{id:surfClipId},defs);
    element(svg,'path',{d:fillPathD},surfClip);
    element(svg,'path',{d:fillPathD,fill:'#edf2ef',stroke:'none'},terrainGroup);
    const p0=P(0,0);
    svg.setAttribute('data-slope-origin-x',p0.x);
    if(s.terrain.markers&&s.terrain.markers.length){
      line(P(worldMin,0),P(worldMax,0),{stroke:'#cedadd','stroke-width':1,'stroke-dasharray':'4 5'},terrainGroup);
      for(const m of s.terrain.markers){
        const pm=P(m.x,m.z);
        if(pm.x<26||pm.x>W-26)continue;
        line({x:pm.x,y:44},{x:pm.x,y:Math.min(H-33,pm.y+28)},{stroke:'#d7e0e3','stroke-width':1,'stroke-dasharray':'4 5'},terrainGroup);
        if(m.label&&pm.x>50&&pm.x<W-50&&pm.y>55&&pm.y<H-22)label(svg,pm.x,Math.min(H-12,pm.y+26),m.label,{'font-size':11});
      }
    }else if(Number.isFinite(s.terrain.R)){
      line(P(worldMin,0),P(worldMax,0),{stroke:'#cedadd','stroke-width':1,'stroke-dasharray':'4 5'},terrainGroup);
      line({x:p0.x,y:44},{x:p0.x,y:Math.min(H-33,p0.y+28)},{stroke:'#d7e0e3','stroke-width':1,'stroke-dasharray':'4 5'},terrainGroup);
      if(p0.x>45&&p0.x<W-45&&p0.y>55&&p0.y<H-25)label(svg,p0.x,Math.min(H-12,p0.y+27),'坡脚 x = 0',{'font-size':11});
    }
    element(svg,'path',{d:path.join(' '),fill:'none',stroke:'#5d747b','stroke-width':3.4,'clip-path':`url(#${surfClipId})`,'data-surface-stroke':'true'},terrainGroup);
    if(opts.ghostState&&compareKind==='ramps'){
      const gs=opts.ghostState,gColor=opts.ghostSlot==='B'?'#7d4399':'#246e92';
      const PG=(x,z)=>({x:left+(x-gs.pose.x-xmin)*scale,y:top+(zmax-(z-gs.pose.z))*scale});
      const gMin=gs.pose.x+xmin,gMax=gs.pose.x+xmax,gPath=[];
      for(let i=0;i<=300;i++){const x=gMin+(gMax-gMin)*i/300,p=PG(x,M.ground(x,gs.terrain));gPath.push(`${i?'L':'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`);}
      element(svg,'path',{d:gPath.join(' '),fill:'none',stroke:gColor,'stroke-width':1.6,'stroke-dasharray':'5 4',opacity:'0.65'},terrainGroup);
    }
    for(let x=Math.ceil(worldMin/10)*10;x<=worldMax;x+=10){const p=P(x,M.ground(x,s.terrain));line({x:p.x-2,y:p.y+6},{x:p.x+2,y:p.y+12},{stroke:'#c5d2cd','stroke-width':1,'data-ground-x':x},terrainGroup);}
    label(svg,28,25,'车尾',{'text-anchor':'start','font-size':12,fill:'#63797f'});
    label(svg,W-28,25,'车头 →',{'text-anchor':'end','font-size':12,fill:'#63797f'});
    const prefix=slotPrefix();
    const banner=opts.ghostState?`${compareKind==='ramps'?'同车叠图':'同坡叠图'}：实线 ${prefix} ${slot} · 虚线 ${prefix} ${opts.ghostSlot}`:'车身中心固定 · 比例尺固定 · 坡面向左';
    label(svg,W/2,25,banner,{'font-size':W<600?10:12,fill:'#819197'});

    if(opts.ghostState){
      const gs=opts.ghostState;
      const PG=compareKind==='ramps'?(x,z)=>({x:left+(x-gs.pose.x-xmin)*scale,y:top+(zmax-(z-gs.pose.z))*scale}):P;
      drawVehicle(svg,gs,PG,scale,W,{ghost:true,ghostSlot:opts.ghostSlot});
    }
    drawVehicle(svg,s,P,scale,W,{ghost:false,defs,slot});
    drawInteractionOverlay(svg,s,P,scale,W,slot);

    const length=10,bar=length*scale;
    if(bar<W*.4){line({x:W-28-bar,y:H-15},{x:W-28,y:H-15},{stroke:'#83999f','stroke-width':1.5});label(svg,W-28-bar/2,H-21,'10 mm',{'font-size':10,fill:'#748b92'});}
  }

  function formatGap(gap,touching){if(touching)return '接地';if(gap<.01)return '间隙 < 0.01 mm';return `${f(gap)} mm`;}
  function resultText(s){
    const on=s.wheels.filter(w=>w.kind==='main'&&w.touching),off=s.wheels.filter(w=>w.kind==='main'&&!w.touching),frogs=s.activeFrogs.map(w=>w.name);
    if(s.nearLimit)return '当前安装参数使姿态接近求解边界，请调高蛙腿或缩小前后偏移。';
    if(s.bodyContacts.length)return `${[...new Set(s.bodyContacts.map(b=>b.name))].join('、')}触地${off.length?'，'+off.map(w=>w.name).join('、')+'离地。':'。'}`;
    if(off.length===2&&frogs.length)return `${frogs.join('、')}架起车体，两只主轮离地。`;
    if(off.length===1&&frogs.length)return `${frogs.join('、')}参与支撑，${off[0].name}离地。`;
    if(on.length===2)return '前后主轮均接地'+(frogs.length?'，'+frogs.join('、')+'同时接地。':'。');
    return '接地点：'+s.contacts.map(c=>c.name).join('、')+'。';
  }
  function partItems(s){
    const items=s.wheels.map(w=>({key:`wheel-${w.id}`,name:w.name,gap:w.gap,touching:w.touching,kind:w.kind}));
    const frame=s.segments.filter(b=>b.type==='frame');
    items.push({key:'frame',name:'车架最低处',gap:Math.min(...frame.map(b=>b.gap)),touching:frame.some(b=>b.touching),kind:'body'});
    for(const p of s.polygons)items.push({key:p.id,name:p.name,gap:p.gap,touching:p.touching,kind:'body'});
    const brackets=s.segments.filter(b=>b.type!=='frame');
    if(brackets.length)items.push({key:'brackets',name:'连接支架最低处',gap:Math.min(...brackets.map(b=>b.gap)),touching:brackets.some(b=>b.touching),kind:'body'});
    return items;
  }
  function updateStrip(s,suffix=''){
    $(`pitch${suffix}`).textContent=f(degrees(s.pose.theta),2)+'°';
    $(`main-grounded${suffix}`).textContent=s.mainGrounded+' / 2';
    if(s.terrain.kind==='polyline'){
      const obs=M.obstacleFor(s.cfg);
      $(`radius${suffix}`).textContent=s.terrain.name;
      $(`curvature${suffix}`).textContent=(obs.segments||[]).map(seg=>(seg.deltaDeg>0?'+':'')+seg.deltaDeg+'°').join(' / ')||'折线';
    }else if(s.terrain.id!=='curve'&&Number.isFinite(s.terrain.R)){
      $(`radius${suffix}`).textContent=f(s.terrain.R,1)+' mm';
      $(`curvature${suffix}`).textContent=`${f(1/s.terrain.R,5)} mm⁻¹ · +${f(s.terrain.angleDeg,2)}°`;
    }else{
      $(`radius${suffix}`).textContent=Number.isFinite(s.terrain.R)?f(s.terrain.R,1)+' mm':'∞';
      $(`curvature${suffix}`).textContent=Number.isFinite(s.terrain.R)?f(1/s.terrain.R,5)+' mm⁻¹':'0';
    }
  }

  function renderCompareUI(){
    const prefix=slotPrefix();
    dom.compareToggle.setAttribute('aria-pressed',compareMode?'true':'false');
    dom.compareToggle.textContent=compareMode?'退出对比':'对比模式';
    dom.compareBar.hidden=!compareMode;
    dom.compareDiff.hidden=!compareMode;
    dom.kindBtnCars.classList.toggle('is-active',compareKind==='cars');
    dom.kindBtnRamps.classList.toggle('is-active',compareKind==='ramps');
    dom.slotBtnA.classList.toggle('is-active',activeSlot==='A');
    dom.slotBtnB.classList.toggle('is-active',activeSlot==='B');
    dom.slotBtnLabelA.textContent=`${prefix} A`;
    dom.slotBtnLabelB.textContent=`${prefix} B`;
    dom.slotTitleA.textContent=`${prefix} A`;
    dom.slotTitleB.textContent=`${prefix} B`;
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
    dom.slotTagA.textContent=activeSlot==='A'?'编辑中':'点击编辑';
    dom.slotTagB.textContent=activeSlot==='B'?'编辑中':'点击编辑';
    dom.compareCopy.textContent=activeSlot==='A'?'同步 A → B':'同步 B → A';
    if(compareMode&&compareKind==='ramps'&&slots.A&&slots.B){
      const r=syncPositionSliderBounds(slots[activeSlot]);
      const cur=dom.position.valueAsNumber;
      if(Number.isFinite(cur)&&(cur<r.min||cur>r.max))dom.position.value=String(Math.max(r.min,Math.min(r.max,cur)));
    }else if(slots[activeSlot]){
      syncPositionSliderBounds(slots[activeSlot]);
    }
    dom.summary.hidden=compareMode;
    dom.cards.hidden=compareMode;
    dom.compareResults.hidden=!isOverlay;
  }

  function renderSplitParts(container,keys,mapSelf,mapOther){
    container.replaceChildren();
    for(const k of keys){
      const self=mapSelf.get(k),other=mapOther.get(k),name=(self||other).name;
      const changed=(!self||!other)||(self.touching!==other.touching)||Math.abs(self.gap-other.gap)>0.05;
      const cls=!self?'muted':self.touching?'on':self.kind==='body'?'':'off';
      const row=document.createElement('div');
      row.className=`slot-part-row ${cls}${changed?' is-diff':''}`;
      const labelEl=document.createElement('span'),valEl=document.createElement('strong');
      labelEl.textContent=name;
      valEl.textContent=self?formatGap(self.gap,self.touching):'未启用';
      row.append(labelEl,valEl);
      container.appendChild(row);
    }
  }

  function renderCompareResults(sA,sB){
    const prefix=slotPrefix();
    const diffs=compareKind==='ramps'?M.diffTerrains(sA.cfg,sB.cfg):M.diffConfigs(sA.cfg,sB.cfg);
    const dPitch=degrees(sB.pose.theta-sA.pose.theta);
    dom.compareDiff.replaceChildren();
    const pitchChip=document.createElement('span');
    pitchChip.className='diff-chip';
    pitchChip.textContent=`俯仰差 Δ(B−A)：${dPitch>=0?'+':''}${f(dPitch,2)}°`;
    dom.compareDiff.appendChild(pitchChip);
    if(diffs.length){
      const lbl=document.createElement('span');lbl.textContent=compareKind==='ramps'?'坡道差异：':'车况差异：';dom.compareDiff.appendChild(lbl);
      for(const d of diffs){const chip=document.createElement('span');chip.className='diff-chip';chip.textContent=d;dom.compareDiff.appendChild(chip);}
    }else{
      const lbl=document.createElement('span');
      lbl.textContent=compareKind==='ramps'
        ?`坡道 A 与 B 当前坡面一致 — 可在左侧 01 区修改坡道 ${activeSlot}。`
        :`车况 A 与 B 当前参数一致 — 可在左侧表单或画布直接拖动修改车况 ${activeSlot}。`;
      dom.compareDiff.appendChild(lbl);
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

    const rowsHtml=keys.map(k=>{
      const a=mapA.get(k),b=mapB.get(k),name=(a||b).name;
      const tA=a?formatGap(a.gap,a.touching):'未启用';
      const tB=b?formatGap(b.gap,b.touching):'未启用';
      const clsA=!a?'muted':a.touching?'on':a.kind==='body'?'':'off';
      const clsB=!b?'muted':b.touching?'on':b.kind==='body'?'':'off';
      const changed=(!a||!b)||(a.touching!==b.touching)||Math.abs(a.gap-b.gap)>0.05;
      return `<tr class="${changed?'is-diff':''}"><td>${name}</td><td class="${clsA}">${tA}</td><td class="${clsB}">${tB}</td></tr>`;
    }).join('');

    dom.compareResults.innerHTML=`
      <div class="compare-summary-grid">
        <article class="compare-summary-card"><header><strong><i class="slot-dot a"></i> ${prefix} A</strong><span class="compare-delta">俯仰 ${f(degrees(sA.pose.theta),2)}° · 主轮 ${sA.mainGrounded}/2</span></header><p>${resultText(sA)}</p></article>
        <article class="compare-summary-card slot-b"><header><strong><i class="slot-dot b"></i> ${prefix} B</strong><span class="compare-delta">俯仰 ${f(degrees(sB.pose.theta),2)}° · 主轮 ${sB.mainGrounded}/2</span></header><p>${resultText(sB)}</p></article>
      </div>
      <table class="compare-table" aria-label="${prefix} A 与 ${prefix} B 接触间隙对比">
        <thead><tr><th>部位</th><th>${prefix} A</th><th>${prefix} B</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
  }

  function hideLoupe(){
    if(loupeState&&loupeState.svg&&loupeState.svg.style.cursor==='crosshair')loupeState.svg.style.cursor='';
    loupeState=null;
    if(dom.loupe)dom.loupe.hidden=true;
    if(dom.loupeSvg)dom.loupeSvg.replaceChildren();
  }
  function updateLoupe(){
    if(animation===null||!loupeState||dragState||!dom.loupe||!dom.loupeSvg){hideLoupe();return;}
    const svg=loupeState.svg,rect=svg.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||loupeState.clientX<rect.left||loupeState.clientX>rect.right||loupeState.clientY<rect.top||loupeState.clientY>rect.bottom){hideLoupe();return;}
    const vb=(svg.getAttribute('viewBox')||'0 0 320 330').split(/\s+/).map(Number);
    const vbW=vb[2]||rect.width,vbH=vb[3]||rect.height;
    const ptX=(loupeState.clientX-rect.left)*(vbW/rect.width);
    const ptY=(loupeState.clientY-rect.top)*(vbH/rect.height);
    const spanX=(LOUPE_SIZE/(rect.width/vbW))/LOUPE_ZOOM;
    const spanY=(LOUPE_SIZE/(rect.height/vbH))/LOUPE_ZOOM;
    dom.loupeSvg.setAttribute('viewBox',`${(ptX-spanX/2).toFixed(2)} ${(ptY-spanY/2).toFixed(2)} ${spanX.toFixed(2)} ${spanY.toFixed(2)}`);
    dom.loupeSvg.replaceChildren();
    for(const child of svg.children){
      const tag=child.tagName?child.tagName.toLowerCase():'';
      if(tag==='title'||tag==='desc'||child.getAttribute('data-layer')==='drag-overlay')continue;
      const clone=child.cloneNode(true);
      const idNodes=[...(clone.hasAttribute&&clone.hasAttribute('id')?[clone]:[]),...Array.from(clone.querySelectorAll('[id]'))];
      for(const node of idNodes){
        const cid=node.getAttribute('id');
        if(cid)node.setAttribute('id',`loupe-${cid}`);
      }
      const clipped=[...(clone.hasAttribute&&clone.hasAttribute('clip-path')?[clone]:[]),...Array.from(clone.querySelectorAll('[clip-path]'))];
      for(const el of clipped){
        const ref=el.getAttribute('clip-path');
        if(ref&&ref.startsWith('url(#'))el.setAttribute('clip-path',`url(#loupe-${ref.slice(5)}`);
      }
      const dots=[...(clone.hasAttribute&&clone.hasAttribute('data-contact-dot')?[clone]:[]),...Array.from(clone.querySelectorAll('[data-contact-dot="true"]'))];
      for(const dot of dots){
        const dr=Number(dot.getAttribute('r'));
        if(Number.isFinite(dr)&&dr>0)dot.setAttribute('r',(dr*1.2/LOUPE_ZOOM).toFixed(2));
        const sw=Number(dot.getAttribute('stroke-width'));
        if(Number.isFinite(sw)&&sw>0)dot.setAttribute('stroke-width',(sw*1.2/LOUPE_ZOOM).toFixed(2));
      }
      const crispStrokes=[...(clone.hasAttribute&&(clone.hasAttribute('data-surface-stroke')||clone.hasAttribute('data-inner-stroke'))?[clone]:[]),...Array.from(clone.querySelectorAll('[data-surface-stroke="true"],[data-inner-stroke="true"]'))];
      for(const st of crispStrokes){
        const sw=Number(st.getAttribute('stroke-width'));
        if(Number.isFinite(sw)&&sw>0)st.setAttribute('stroke-width',(sw*1.3/LOUPE_ZOOM).toFixed(2));
      }
      const texts=tag==='text'?[clone]:Array.from(clone.querySelectorAll('text'));
      for(const tx of texts){
        const fs=Number(tx.getAttribute('font-size'));
        if(Number.isFinite(fs)&&fs>0)tx.setAttribute('font-size',(fs/1.7).toFixed(2));
      }
      dom.loupeSvg.appendChild(clone);
    }
    const left=clamp(loupeState.clientX-LOUPE_SIZE/2,8,Math.max(8,window.innerWidth-LOUPE_SIZE-8));
    const top=clamp(loupeState.clientY-LOUPE_SIZE/2,8,Math.max(8,window.innerHeight-LOUPE_SIZE-8));
    dom.loupe.style.left=`${Math.round(left)}px`;
    dom.loupe.style.top=`${Math.round(top)}px`;
    dom.loupe.hidden=false;
  }

  function renderAll(){
    renderCompareUI();
    const sActive=states[activeSlot];
    if(!sActive)return;
    $('position-value').textContent=f(sActive.cfg.position*sActive.cfg.wheelbase,1)+' mm';
    const clearance=sActive.cfg.wheelDiameter/2-sActive.cfg.frameDrop;
    $('axle-summary').textContent=`${compareMode?`正在编辑${slotPrefix()} ${activeSlot} · `:''}轴距 ${f(sActive.cfg.wheelbase,2)} mm · 主轮 Ø${f(sActive.cfg.wheelDiameter,1)} mm · 底盘离地 ${f(clearance,2)} mm`;
    $('flat-note').hidden=!(sActive.wheels.some(w=>w.kind==='frog'&&(w.r-w.z)>sActive.cfg.wheelDiameter/2+.002));
    $('flat-note').textContent='当前至少一个蛙腿导轮低于主轮最低点，平地也会架起车轮；请调小蛙腿直径或调高托板。';
    const rMain=sActive.cfg.wheelDiameter/2;
    const trs=M.trays(sActive.cfg);
    const draggingBrake=(sActive.cfg.brakes||[]).find(b=>{
      if(!b.enabled)return false;
      const tr=trs.find(t=>t.id===b.id);
      return tr&&(rMain+tr.bottom-b.thickness)<0.05;
    });
    $('brake-note').hidden=!draggingBrake;
    $('brake-note').textContent=draggingBrake?`${draggingBrake.name}在平地已蹭地（离地 < 0.05 mm），平跑也会一直拖刹，请换薄海绵或调高托板。`:'';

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
        n.className='contact-item '+(item.touching?'on':item.kind==='body'?'clear':'off');
        const name=document.createElement('span'),value=document.createElement('strong');
        name.textContent=item.name;value.textContent=formatGap(item.gap,item.touching);
        n.append(name,value);dom.cards.appendChild(n);
      }
      updateStrip(s,'');
      drawScene(dom.svg,s,'A');
    }
    if(animation!==null&&loupeState)updateLoupe();
    else if(dom.loupe&&!dom.loupe.hidden)hideLoupe();
  }

  function update(opts={}){
    const cfg=readConfig(),errors=M.validate(cfg);
    dom.error.hidden=!errors.length;
    if(errors.length){dom.error.textContent=errors[0]+'；画面保留上一次有效配置。';return;}
    slots[activeSlot]=M.clone(cfg);
    // Synchronize shared dimensions according to compareKind.
    if(compareMode){
      const other=activeSlot==='A'?'B':'A';
      if(!slots[other])slots[other]=M.clone(cfg);
      if(compareKind==='ramps'){
        copyVehicleSetup(cfg,slots[other]);
        if(!opts.keepOtherPosition)slots[other].position=M.syncPositionAcrossTerrains(cfg,slots[other]);
      }else{
        slots[other].terrainId=cfg.terrainId;
        slots[other].curvature=cfg.curvature;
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
    activeSlot=slot;
    hoverState=null;
    applyConfigToForm(slots[activeSlot]);
    if(shouldRender)update();
  }

  function setCompareKind(kind){
    if(kind===compareKind)return;
    stop();
    compareKind=kind;
    hoverState=null;
    if(compareMode){
      const other=activeSlot==='A'?'B':'A';
      if(!slots[other])slots[other]=M.clone(slots[activeSlot]);
      if(compareKind==='ramps'){
        copyVehicleSetup(slots[activeSlot],slots[other]);
        if(M.diffTerrains(slots.A,slots.B).length===0){
          const curId=slots[activeSlot].terrainId||'curve';
          const alt=M.OBSTACLES.find(o=>o.id!==curId);
          if(alt){
            slots[other].terrainId=alt.id;
            slots[other].position=M.syncPositionAcrossTerrains(slots[activeSlot],slots[other]);
          }
        }
      }else{
        slots[other].terrainId=slots[activeSlot].terrainId;
        slots[other].curvature=slots[activeSlot].curvature;
        slots[other].position=slots[activeSlot].position;
      }
      cameraKey=null;
      update();
    }else{
      renderCompareUI();
    }
  }

  function toggleCompareMode(){
    stop();
    compareMode=!compareMode;
    hoverState=null;
    if(compareMode){
      if(!slots.B){
        slots.B=M.clone(slots.A);
        activeSlot='B';
      }
      if(compareKind==='ramps'){
        copyVehicleSetup(slots.A,slots.B);
        if(M.diffTerrains(slots.A,slots.B).length===0){
          const alt=M.OBSTACLES.find(o=>o.id!==(slots.A.terrainId||'curve'));
          if(alt)slots.B.terrainId=alt.id;
        }
        slots.B.position=M.syncPositionAcrossTerrains(slots.A,slots.B);
      }else{
        slots.B.terrainId=slots.A.terrainId;
        slots.B.curvature=slots.A.curvature;
        slots.B.position=slots.A.position;
      }
      applyConfigToForm(slots[activeSlot]);
    }else{
      activeSlot='A';
      applyConfigToForm(slots.A);
    }
    cameraKey=null;
    update();
  }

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
    return {x:s.pose.x+cam.xmin+(pt.x-cam.left)/cam.scale,z:s.pose.z+cam.zmax-(pt.y-cam.top)/cam.scale};
  }
  function setDragValuesInForm(kind,id,vals,cfg){
    if(kind==='frog'){
      const row=document.querySelector(`[data-frog="${id}"]`);
      row.querySelector('[data-field="axleDist"]').value=vals.axleDist;
    }else{
      const row=document.querySelector(`[data-brake="${id}"]`);
      const br=(cfg&&cfg.brakes||[]).find(b=>b.id===id)||{id,length:14};
      const ed=Math.max(0,Math.round(M.brakeEdgeDist({id,length:br.length,dx:vals.dx},cfg)*10)/10);
      row.querySelector('[data-field="edgeDist"]').value=ed;
    }
  }
  function bindCanvasDrag(svg){
    svg.addEventListener('pointerdown',e=>{
      if(e.pointerType==='mouse'&&e.button!==0)return;
      const slot=slotForSvg(svg),s=states[slot],cam=cameras[slot];
      if(!s||!cam)return;
      const pt=eventToSvg(svg,e),w=svgToWorld(pt,s,cam);
      const pick=M.pickDraggable(s,w.x,w.z,SNAP_GRAB_PX/cam.scale);
      if(!pick){
        if(compareMode&&compareView==='split'&&slot!==activeSlot)setActiveSlot(slot);
        return;
      }
      e.preventDefault();
      stop();
      if(compareMode&&slot!==activeSlot)setActiveSlot(slot,false);
      const curCfg=slots[slot];
      const startLocal=pick.kind==='frog'
        ?(()=>{const fg=curCfg.frogs.find(g=>g.id===pick.id),tr=M.trays(curCfg).find(t=>t.id===M.trayIdForFrog(pick.id));return {x:M.frogX(fg,curCfg),z:tr?tr.z:-curCfg.frameDrop-M.TRAY_THICKNESS/2};})()
        :{dx:curCfg.brakes.find(b=>b.id===pick.id).dx};
      dragState={svg,slot,pointerId:e.pointerId,target:pick,startSvg:pt,startPose:{...s.pose},startCamera:{...cam},startLocal,snaps:[]};
      hoverState=null;
      svg.style.cursor='grabbing';
      try{svg.setPointerCapture(e.pointerId);}catch(_){}
      dom.dragStatus.textContent=`正在拖动：${pick.name}${pick.snapped?'（已自动吸附）':''}`;
      renderAll();
    });
    svg.addEventListener('pointermove',e=>{
      if(dragState){
        if(dragState.svg!==svg)return;
        const pt=eventToSvg(svg,e);
        const dwx=(pt.x-dragState.startSvg.x)/dragState.startCamera.scale;
        const dwz=-(pt.y-dragState.startSvg.y)/dragState.startCamera.scale;
        const delta=M.worldToBodyDelta(dwx,dwz,dragState.startPose.theta);
        const raw=dragState.target.kind==='frog'
          ?{x:dragState.startLocal.x+delta.dx,z:dragState.startLocal.z+delta.dz}
          :{dx:dragState.startLocal.dx+delta.dx};
        const snapped=M.snapDragValue(dragState.target.kind,dragState.target.id,raw,slots[dragState.slot]);
        dragState.snaps=snapped.snaps;
        setDragValuesInForm(dragState.target.kind,dragState.target.id,snapped,slots[dragState.slot]);
        const coordText=dragState.target.kind==='frog'
          ?`距${dragState.target.id==='front'?'前':'后'}轴 ${f(snapped.axleDist,1)} mm`
          :(()=>{const br=slots[dragState.slot].brakes.find(b=>b.id===dragState.target.id);const ed=Math.max(0,M.brakeEdgeDist({id:dragState.target.id,length:br.length,dx:snapped.dx},slots[dragState.slot]));return `${dragState.target.id==='front'?'前沿距前托板最前边':'后沿距尾托板最后边'} ${f(ed,1)} mm`;})();
        dom.dragStatus.textContent=`拖动 ${dragState.target.name}：${coordText}${snapped.snaps.length?' · '+snapped.snaps.join(' / '):''}`;
        update();
        return;
      }
      if(animation!==null){
        if(e.pointerType==='touch')return;
        if(hoverState){hoverState=null;dom.dragStatus.textContent='';}
        svg.style.cursor='crosshair';
        loupeState={svg,clientX:e.clientX,clientY:e.clientY};
        updateLoupe();
        return;
      }
      const slot=slotForSvg(svg),s=states[slot],cam=cameras[slot];
      if(!s||!cam)return;
      const pt=eventToSvg(svg,e),w=svgToWorld(pt,s,cam);
      const pick=M.pickDraggable(s,w.x,w.z,SNAP_GRAB_PX/cam.scale);
      if(pick){
        svg.style.cursor='grab';
        hoverState={svg,slot,target:pick,pointerSvg:pt};
        dom.dragStatus.textContent=`可拖动：${pick.name}${pick.snapped?'（附近自动吸附）':''}`;
        renderAll();
      }else if(hoverState&&hoverState.svg===svg){
        svg.style.cursor='';
        hoverState=null;
        dom.dragStatus.textContent='';
        renderAll();
      }
    });
    function endDrag(e){
      if(!dragState||dragState.svg!==svg)return;
      try{svg.releasePointerCapture(e.pointerId);}catch(_){}
      dragState=null;
      svg.style.cursor='';
      dom.dragStatus.textContent='';
      cameraKey=null;
      update();
    }
    svg.addEventListener('pointerup',endDrag);
    svg.addEventListener('pointercancel',endDrag);
    svg.addEventListener('pointerenter',e=>{
      if(!dragState&&animation!==null&&e.pointerType!=='touch'){
        if(hoverState){hoverState=null;dom.dragStatus.textContent='';}
        svg.style.cursor='crosshair';
        loupeState={svg,clientX:e.clientX,clientY:e.clientY};
        updateLoupe();
      }
    });
    svg.addEventListener('pointerleave',()=>{
      if(loupeState&&loupeState.svg===svg)hideLoupe();
      if(!dragState&&hoverState&&hoverState.svg===svg){
        hoverState=null;
        svg.style.cursor='';
        dom.dragStatus.textContent='';
        renderAll();
      }
    });
  }
  bindCanvasDrag(dom.svg);
  bindCanvasDrag(dom.svgB);

  function stop(){hideLoupe();if(animation!==null)cancelAnimationFrame(animation);animation=null;previousTime=null;dom.play.textContent='沿坡演示';dom.play.setAttribute('aria-pressed','false');}
  function advancePosition(pos,step,range){
    const span=range.max-range.min||1;
    let next=pos+step;
    if(next>range.max)next=range.min+((next-range.min)%span);
    return next;
  }
  function tick(time){
    const range=activePlayRange(activeSlot);
    const speed=BASE_PLAY_SPEED*playSpeed;
    if(previousTime!==null){
      const delta=Math.min(time-previousTime,80)/1000;
      const step=delta*speed;
      dom.position.value=String(advancePosition(Number(dom.position.value),step,range));
      update();
    }
    previousTime=time;
    animation=requestAnimationFrame(tick);
  }
  dom.play.addEventListener('click',()=>{
    if(animation!==null){stop();return;}
    hoverState=null;
    dom.dragStatus.textContent='';
    if(dom.svg.style.cursor==='grab')dom.svg.style.cursor='';
    if(dom.svgB&&dom.svgB.style.cursor==='grab')dom.svgB.style.cursor='';
    const range=activePlayRange(activeSlot);
    const cur=Number(dom.position.value);
    if(cur<range.min||cur>=range.max)dom.position.value=String(range.min);
    dom.play.textContent='暂停演示';dom.play.setAttribute('aria-pressed','true');previousTime=null;animation=requestAnimationFrame(tick);
  });
  dom.playSpeed.addEventListener('change',()=>{
    const v=Number(dom.playSpeed.value);
    if(Number.isFinite(v)&&v>0)playSpeed=v;
  });
  $('obstacle-options').addEventListener('change',e=>{
    if(e.target&&e.target.name==='terrain-mode'){
      stop();
      if(compareMode&&compareKind==='ramps')hideSuggestion();
      syncTerrainUI(e.target.value,true);
      cameraKey=null;
      update();
    }
  });
  dom.form.addEventListener('submit',e=>e.preventDefault());
  dom.form.addEventListener('input',()=>{stop();cancelAnimationFrame(raf);raf=requestAnimationFrame(update);});
  dom.form.addEventListener('change',()=>{stop();cancelAnimationFrame(raf);update();});
  dom.position.addEventListener('input',()=>{stop();cancelAnimationFrame(raf);raf=requestAnimationFrame(update);});
  $('curvature-slider').addEventListener('input',()=>{stop();if(compareMode&&compareKind==='ramps')hideSuggestion();syncCurvature('slider');update();});
  $('curvature-input').addEventListener('input',()=>{if(compareMode&&compareKind==='ramps')hideSuggestion();syncCurvature('number');});
  $('curvature-input').addEventListener('change',()=>{if(compareMode&&compareKind==='ramps')hideSuggestion();syncCurvature('number');update();});
  for(const [id,delta]of [['curvature-minus',-.0001],['curvature-plus',.0001]])$(id).addEventListener('click',()=>{stop();if(compareMode&&compareKind==='ramps')hideSuggestion();$('curvature-input').value=f(Math.max(0,Math.min(1,($('curvature-input').valueAsNumber||0)+delta)),8);syncCurvature('number');update();});
  $('flat').addEventListener('click',()=>{stop();if(compareMode&&compareKind==='ramps')hideSuggestion();$('curvature-input').value=0;syncCurvature('number');update();});
  $('reference-curve').addEventListener('click',()=>{stop();if(compareMode&&compareKind==='ramps')hideSuggestion();$('curvature-input').value=f(1/(1.8*($('wheelbase').valueAsNumber||80)),8);syncCurvature('number');update();});
  function hideSuggestion(){
    closeBlueprintModal();
    suggestionState=null;
    dom.suggestCard.hidden=true;
    dom.suggestCard.replaceChildren();
  }
  function closeBlueprintModal(){
    if(dom.blueprintModal)dom.blueprintModal.hidden=true;
  }
  function drawFlatBlueprint(svg,plan){
    if(!svg||!plan)return;
    const W=960,H=500;
    svg.setAttribute('viewBox',`0 0 ${W} ${H}`);
    svg.replaceChildren();
    const s=M.solve({...plan.cfg,terrainId:'curve',curvature:0,position:0});
    if(!s||s.errors?.length)return;
    const pts=worldExtent(s);
    const padX=14;
    const xmin=Math.min(...pts.map(p=>p.x))-padX,xmax=Math.max(...pts.map(p=>p.x))+padX;
    const zMin=Math.min(0,Math.min(...pts.map(p=>p.z))),zMax=Math.max(15,Math.max(...pts.map(p=>p.z)));
    const scale=Math.min((W-88)/Math.max(40,xmax-xmin),142/Math.max(12,zMax-zMin));
    const groundY=292;
    const left=(W-(xmax-xmin)*scale)/2;
    const P=(x,z)=>({x:left+(x-xmin)*scale,y:groundY-z*scale});

    const titleEl=element(svg,'title');
    titleEl.textContent=`Top ${plan.rank} 推荐方案 · 平地装配放大图`;
    element(svg,'rect',{x:0,y:0,width:W,height:H,fill:'#ffffff'},svg);

    // Subtle 10mm engineering grid in the vehicle band (strictly clipped to y=116..292)
    const gridG=element(svg,'g',{'data-layer':'blueprint-grid'});
    const xTickStart=Math.ceil(xmin/10)*10;
    for(let x=xTickStart;x<=xmax;x+=10){
      const px=P(x,0).x;
      if(px<32||px>W-32)continue;
      element(svg,'line',{x1:px,y1:122,x2:px,y2:groundY,stroke:'#f1f5f5','stroke-width':1},gridG);
    }
    for(let z=10;z<=zMax+2;z+=10){
      const py=P(0,z).y;
      if(py<122||py>groundY)continue;
      element(svg,'line',{x1:32,y1:py,x2:W-32,y2:py,stroke:'#f1f5f5','stroke-width':1},gridG);
    }

    // Flat ground band
    const gStart=Math.max(24,P(xmin,0).x-10),gEnd=Math.min(W-24,P(xmax,0).x+10);
    element(svg,'rect',{x:gStart,y:groundY,width:gEnd-gStart,height:13,fill:'#eef4f1'},svg);
    element(svg,'rect',{x:gStart,y:groundY,width:gEnd-gStart,height:2.2,fill:'#526c74'},svg);
    for(let x=xTickStart;x<=xmax;x+=10){
      const px=P(x,0).x;
      if(px<gStart+6||px>gEnd-6)continue;
      element(svg,'line',{x1:px,y1:groundY+3,x2:px,y2:groundY+9,stroke:'#c4d3ce','stroke-width':1},svg);
    }
    label(svg,34,126,'← 车尾',{'text-anchor':'start','font-size':11,fill:'#7b9197','font-weight':600});
    label(svg,W-34,126,'车头 →',{'text-anchor':'end','font-size':11,fill:'#7b9197','font-weight':600});

    // Wheelbase L dimension cleanly below ground
    const axL=P(-s.cfg.wheelbase/2,0).x,axR=P(s.cfg.wheelbase/2,0).x,dimY=groundY+28;
    element(svg,'line',{x1:axL,y1:groundY+2,x2:axL,y2:dimY+4,stroke:'#b9c8cc','stroke-width':1,'stroke-dasharray':'2 2'},svg);
    element(svg,'line',{x1:axR,y1:groundY+2,x2:axR,y2:dimY+4,stroke:'#b9c8cc','stroke-width':1,'stroke-dasharray':'2 2'},svg);
    element(svg,'line',{x1:axL,y1:dimY,x2:axR,y2:dimY,stroke:'#8da2a8','stroke-width':1.2},svg);
    element(svg,'rect',{x:(axL+axR)/2-48,y:dimY-9,width:96,height:17,rx:4,fill:'#fff'},svg);
    label(svg,(axL+axR)/2,dimY+3,`轴距 ${f(s.cfg.wheelbase,0)} mm`,{'font-size':10,fill:'#637b82'});

    // 10 mm reference scale bar on right
    const bar10=10*scale;
    if(bar10<180){
      const bx2=W-34,bx1=bx2-bar10,by=dimY;
      element(svg,'line',{x1:bx1,y1:by,x2:bx2,y2:by,stroke:'#799096','stroke-width':1.6},svg);
      element(svg,'line',{x1:bx1,y1:by-3,x2:bx1,y2:by+3,stroke:'#799096','stroke-width':1.3},svg);
      element(svg,'line',{x1:bx2,y1:by-3,x2:bx2,y2:by+3,stroke:'#799096','stroke-width':1.3},svg);
      label(svg,(bx1+bx2)/2,by-6,'10 mm',{'font-size':10,fill:'#748b92'});
    }

    // Vehicle geometry (high-clarity zoom)
    const bpDefs=element(svg,'defs',{},svg);
    const vehG=element(svg,'g',{'data-layer':'blueprint-vehicle'});
    for(const b of s.segments){
      const a=P(b.wa.x,b.wa.z),ptB=P(b.wb.x,b.wb.z);
      const color=b.type==='arm'?'#66818c':b.type==='bracket'||b.type==='trayMount'?'#294855':'#81949c';
      element(svg,'line',{x1:a.x,y1:a.y,x2:ptB.x,y2:ptB.y,stroke:color,'stroke-width':Math.max(b.type==='frame'?2:2.4,b.r*2*scale),'stroke-linecap':'round'},vehG);
    }
    for(const type of ['brake','tray'])for(const b of s.polygons.filter(p=>p.type===type)){
      const ptsStr=b.worldVertices.map(v=>{const p=P(v.x,v.z);return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;}).join(' ');
      const fill=type==='tray'?'#b83e7c':'#61516c';
      const stroke=type==='tray'?'#96235e':'#43354d';
      const bpClipId=`bp-poly-clip-${b.id}`;
      const bpClip=element(svg,'clipPath',{id:bpClipId},bpDefs);
      element(svg,'polygon',{points:ptsStr},bpClip);
      element(svg,'polygon',{points:ptsStr,fill,stroke:'none'},vehG);
      element(svg,'polygon',{points:ptsStr,fill:'none',stroke,'stroke-width':2.2,'clip-path':`url(#${bpClipId})`},vehG);
      if(type==='brake'&&b.gap*scale>1.5){
        const edge=P(b.closest.x,b.closest.z),q=P(b.closest.contact.x,b.closest.contact.z);
        element(svg,'line',{x1:edge.x,y1:edge.y,x2:q.x,y2:q.y,stroke:'#84618f','stroke-width':1.2,'stroke-dasharray':'3 2'},vehG);
      }
    }
    for(const w of s.wheels){
      const p=P(w.cx,w.cz),r=w.r*scale,strokeW=2.3,drawR=Math.max(2,r-strokeW/2);
      const color=w.kind==='frog'?'#246e92':w.touching?'#138361':'#c17a37';
      element(svg,'circle',{cx:p.x,cy:p.y,r:drawR,fill:w.kind==='frog'?'#246e92':'#fcfdfd',stroke:color,'stroke-width':strokeW},vehG);
      if(w.kind==='frog')element(svg,'circle',{cx:p.x,cy:p.y,r:r*.34,fill:'#8cb5c7',stroke:'none'},vehG);
      else element(svg,'circle',{cx:p.x,cy:p.y,r:Math.min(7,r*.20),fill:'none',stroke:'#b8c8cc','stroke-width':1.3},vehG);
      if(w.touching){
        const q=P(w.contact.x,w.contact.z);
        element(svg,'circle',{cx:q.x,cy:q.y,r:4.5,fill:'#138361',stroke:'#fff','stroke-width':1.3},vehG);
      }
    }

    // TOP BAND (y=16..88): Frog bearing callouts — strictly above vehicle, greedy non-overlapping placement
    const topG=element(svg,'g',{'data-layer':'blueprint-top-callouts'});
    const activeFrogs=s.wheels.filter(w=>w.kind==='frog').sort((a,b)=>a.cx-b.cx);
    if(!activeFrogs.length){
      element(svg,'rect',{x:W/2-145,y:24,width:290,height:32,rx:16,fill:'#f4f7f7',stroke:'#dce5e6'},topG);
      label(svg,W/2,44,'蛙腿导轮：全部关闭（极简无蛙腿）',{'font-size':12,fill:'#647b83','font-weight':600});
    }else{
      const cardW=activeFrogs.length>=3?262:278,cardH=54,cardY=18,gapX=16,margin=28;
      const cards=activeFrogs.map(w=>{
        const spec=plan.structured.frogs.find(item=>item.id===w.id);
        const px=P(w.cx,w.cz);
        return {w,spec,targetX:px.x,targetTopY:px.y-w.r*scale,x:clamp(px.x-cardW/2,margin,W-margin-cardW)};
      });
      for(let i=1;i<cards.length;i++){
        if(cards[i].x<cards[i-1].x+cardW+gapX)cards[i].x=cards[i-1].x+cardW+gapX;
      }
      const overflow=cards[cards.length-1].x+cardW-(W-margin);
      if(overflow>0){
        cards[cards.length-1].x-=overflow;
        for(let i=cards.length-2;i>=0;i--){
          if(cards[i].x+cardW+gapX>cards[i+1].x)cards[i].x=cards[i+1].x-cardW-gapX;
        }
      }
      cards.forEach((c,idx)=>{
        const anchorX=clamp(c.targetX,c.x+18,c.x+cardW-18);
        const elbowY=cardY+cardH+16+idx*7;
        const endY=Math.max(elbowY+4,c.targetTopY-4);
        element(svg,'polyline',{
          points:`${anchorX.toFixed(1)},${cardY+cardH} ${anchorX.toFixed(1)},${elbowY} ${c.targetX.toFixed(1)},${elbowY} ${c.targetX.toFixed(1)},${endY.toFixed(1)}`,
          fill:'none',stroke:'#246e92','stroke-width':1.3,'stroke-dasharray':'3 2'
        },topG);
        element(svg,'circle',{cx:c.targetX,cy:c.targetTopY,r:3.2,fill:'#246e92',stroke:'#fff','stroke-width':1},topG);
        element(svg,'rect',{x:c.x,y:cardY,width:cardW,height:cardH,rx:8,fill:'#f4f9fb',stroke:'#9bc2d4','stroke-width':1.2},topG);
        element(svg,'rect',{x:c.x,y:cardY,width:4,height:cardH,rx:2,fill:'#246e92'},topG);
        const titleSpec=c.spec?`${c.w.name} · ${c.spec.summary.split(' · ')[0]}`:c.w.name;
        const trayName=M.trayIdForFrog(c.w.id)==='front'?'前托板':'后托板';
        const subLine=c.spec?`${c.spec.summary.split(' · ').slice(1).join(' · ')} · 与${trayName}齐平`:`与${trayName}齐平`;
        label(svg,c.x+14,cardY+22,titleSpec,{'text-anchor':'start','font-size':12.5,fill:'#1c3d4a','font-weight':700});
        label(svg,c.x+14,cardY+41,subLine,{'text-anchor':'start','font-size':11,fill:'#4b6770'});
      });
    }

    // BOTTOM BAND (y=368..476): Rear & Front brake callout cards — strictly below ground & wheelbase
    const botG=element(svg,'g',{'data-layer':'blueprint-bottom-callouts'});
    const brakeCards=[
      {side:'rear',cardX:40,trayName:'尾托板'},
      {side:'front',cardX:500,trayName:'前托板'}
    ];
    const bCardW=420,bCardH=104,bCardY=368;
    for(const bc of brakeCards){
      const bSpec=plan.structured.brakes.find(item=>item.id===bc.side);
      const poly=s.polygons.find(p=>p.type==='brake'&&p.side===bc.side);
      const trayPoly=s.polygons.find(p=>p.type==='tray'&&p.id===`tray-${bc.side}`);
      const enabled=Boolean(bSpec&&bSpec.enabled&&poly);
      const bg=enabled?'#faf8fc':'#f7f9f9',bd=enabled?'#b5a3c4':'#dde5e6';
      if(enabled){
        const vL=poly.worldVertices[3],vR=poly.worldVertices[2];
        const cxW=(vL.x+vR.x)/2,czBot=Math.min(vL.z,vR.z);
        const pt=P(cxW,czBot);
        const anchorX=clamp(pt.x,bc.cardX+28,bc.cardX+bCardW-28);
        const elbowY=344;
        const endY=Math.min(elbowY-4,pt.y+4);
        element(svg,'polyline',{
          points:`${anchorX.toFixed(1)},${bCardY} ${anchorX.toFixed(1)},${elbowY} ${pt.x.toFixed(1)},${elbowY} ${pt.x.toFixed(1)},${endY.toFixed(1)}`,
          fill:'none',stroke:'#61516c','stroke-width':1.3,'stroke-dasharray':'3 2'
        },botG);
        element(svg,'circle',{cx:pt.x,cy:pt.y,r:3.2,fill:'#61516c',stroke:'#fff','stroke-width':1},botG);
        // Subtle outer edge clearance highlight on tray
        if(trayPoly&&bSpec.edgeDist>=0.2){
          const edgeEndX=bc.side==='front'?trayPoly.right:trayPoly.left;
          const brakeOuterX=bc.side==='front'?Math.max(...poly.worldVertices.map(v=>v.x)):Math.min(...poly.worldVertices.map(v=>v.x));
          const pe1=P(brakeOuterX,trayPoly.bottom-0.2),pe2=P(edgeEndX,trayPoly.bottom-0.2);
          element(svg,'line',{x1:pe1.x,y1:pe1.y,x2:pe2.x,y2:pe2.y,stroke:'#138361','stroke-width':2.4},botG);
        }
      }
      element(svg,'rect',{x:bc.cardX,y:bCardY,width:bCardW,height:bCardH,rx:8,fill:bg,stroke:bd,'stroke-width':1.2},botG);
      if(enabled)element(svg,'rect',{x:bc.cardX,y:bCardY,width:4,height:bCardH,rx:2,fill:'#61516c'},botG);
      const nameStr=bSpec?bSpec.name:(bc.side==='front'?'前刹车海绵':'后刹车海绵');
      label(svg,bc.cardX+16,bCardY+25,nameStr,{'text-anchor':'start','font-size':13,fill:enabled?'#243b42':'#7a8e94','font-weight':700});
      // Status pill
      const pillText=enabled?'启用':'关闭';
      const pillX=bc.cardX+106,pillY=bCardY+12;
      element(svg,'rect',{x:pillX,y:pillY,width:42,height:18,rx:9,fill:enabled?'#e6f4ed':'#edf2f2'},botG);
      label(svg,pillX+21,pillY+12.5,pillText,{'font-size':10,fill:enabled?'#107456':'#74888e','font-weight':700});
      if(enabled){
        label(svg,bc.cardX+bCardW-14,bCardY+25,`平地离地 ${f(poly.gap,2)} mm`,{'text-anchor':'end','font-size':11,fill:'#138361','font-weight':600});
        label(svg,bc.cardX+16,bCardY+54,`${bSpec.profileLabel} · 海绵长度 ${f(bSpec.length,1).replace(/\.0$/,'')} mm`,{'text-anchor':'start','font-size':12,fill:'#334b52','font-weight':600});
        label(svg,bc.cardX+16,bCardY+77,`${bSpec.positionLabel} · 上表面紧贴${bc.trayName}`,{'text-anchor':'start','font-size':11.5,fill:'#546b72'});
        label(svg,bc.cardX+16,bCardY+95,`主轮 ${f(s.cfg.wheelDiameter,1)} mm · ${bc.trayName}离地底面 ${f(trayPoly?trayPoly.bottom+s.cfg.wheelDiameter/2:0,2)} mm`,{'text-anchor':'start','font-size':10,fill:'#7b9096'});
      }else{
        label(svg,bc.cardX+16,bCardY+58,'当前推荐不粘贴（关闭）',{'text-anchor':'start','font-size':12,fill:'#7a8e94'});
      }
    }
  }
  function openBlueprintModal(rank){
    if(!suggestionState||!dom.blueprintModal)return;
    const {result}=suggestionState;
    const plan=result.top3.find(p=>p.rank===rank)||result.top3[0];
    if(!plan)return;
    dom.blueprintTitle.textContent=`平地装配细节图 · Top ${plan.rank}（${plan.tag}）`;
    dom.blueprintTabs.innerHTML=result.top3.map(p=>`<button type="button" class="seg-btn${p.rank===plan.rank?' is-active':''}" data-blueprint-rank="${p.rank}">Top ${p.rank}</button>`).join('');
    drawFlatBlueprint(dom.blueprintSvg,plan);
    const pct=v=>`${Math.round(v*100)}%`;
    dom.blueprintFoot.innerHTML=`<span><strong>效果预览：</strong>左坡刹车强度 <b>${f(plan.metrics.left.strength,1)}</b>（${pct(plan.metrics.left.ratio)} · 均有效面积 ${Math.round(plan.metrics.left.avgContactArea)} mm² · 切入角 ${f(plan.metrics.left.avgEntryAngleDeg,1)}°） ｜ 右坡强度 <b>${f(plan.metrics.right.strength,1)}</b>（${pct(plan.metrics.right.ratio)}）</span><span class="hint">按 Esc 或点击空白处关闭</span>`;
    dom.blueprintModal.hidden=false;
  }
  function renderSuggestionCard(){
    if(!suggestionState)return;
    const {result,selectedRank}=suggestionState;
    const plan=result.top3.find(p=>p.rank===selectedRank)||result.top3[0];
    if(!plan)return;
    const pct=v=>`${Math.round(v*100)}%`;
    const leftName=M.describeTerrain(slots.A),rightName=M.describeTerrain(slots.B);
    const rGapNote=plan.metrics.right.ratio===0&&Number.isFinite(plan.metrics.right.minGap)?` · 最小间隙 ${f(plan.metrics.right.minGap,2)} mm`:'';
    const tabsHtml=result.top3.map(p=>{
      const active=p.rank===plan.rank;
      return `<button type="button" class="suggest-tab${active?' is-active':''}" data-suggest-rank="${p.rank}" aria-pressed="${active?'true':'false'}">
        <span class="suggest-tab-head"><span>Top ${p.rank} · ${p.tag}</span><span class="suggest-tab-tag">${active?'已生效 · 放大看图':'应用并放大看图'}</span></span>
        <span class="suggest-tab-metrics">强度 左 ${f(p.metrics.left.strength,1)} / 右 ${f(p.metrics.right.strength,1)} · 接触 ${pct(p.metrics.left.ratio)}/${pct(p.metrics.right.ratio)}</span>
      </button>`;
    }).join('');
    const renderSpecRows=items=>items.map(item=>`
      <div class="suggest-spec-row">
        <span class="suggest-spec-name"><span class="spec-badge ${item.enabled?'on':'off'}">${item.enabled?'启用':'关闭'}</span>${item.name}</span>
        <span class="suggest-spec-val">${item.summary}</span>
      </div>`).join('');
    const chipsHtml=plan.changes.length
      ?plan.changes.map(c=>`<span class="diff-chip">${c}</span>`).join('')
      :'<span class="diff-chip">与建议前一致</span>';
    const statsText=result.searchStats?`已遍历 ${result.searchStats.topologiesEvaluated} 种组合（${result.searchStats.candidatesEvaluated} 次方案评估）`:'';
    const isFeasible=result.feasible!==false;
    const headTitle=isFeasible
      ?`自适应设定建议 · 已自动应用 Top ${plan.rank}`
      :'自适应设定建议 · 当前条件无正向优化解';
    const warnHtml=!isFeasible
      ?`<div class="suggest-warn"><span>${result.infeasibleReason||plan.structured.reason}</span>${!result.identicalTerrains?'<button type="button" class="suggest-swap-btn" data-action="swap-and-resuggest">交换左右坡道并重算</button>':''}</div>`
      :'';
    const leftSub=`有效面积 ${Math.round(plan.metrics.left.avgContactArea)} mm²（宽${M.BRAKE_WIDTH}mm）· 行程 ${Math.round(plan.metrics.left.contactLength)} mm（${pct(plan.metrics.left.ratio)}）· 切入角 ${f(plan.metrics.left.avgEntryAngleDeg,1)}°`;
    const rightSub=plan.metrics.right.ratio===0
      ?`0% 接触${rGapNote}`
      :`有效面积 ${Math.round(plan.metrics.right.avgContactArea)} mm² · 行程 ${Math.round(plan.metrics.right.contactLength)} mm（${pct(plan.metrics.right.ratio)}）· 切入角 ${f(plan.metrics.right.avgEntryAngleDeg,1)}°`;
    dom.suggestCard.innerHTML=`
      <div class="suggest-head">
        <strong>${headTitle}</strong>
        <span class="suggest-goal">目标：左侧刹车强度最大化（面积×时长×切入角）· 右侧最小/零接触</span>
      </div>
      ${warnHtml}
      <div class="suggest-tabs" role="group" aria-label="最优 Top 3 方案">${tabsHtml}</div>
      <div class="suggest-metrics">
        <div class="suggest-side is-left"><span>左侧 · ${leftName}（希望刹车强）</span><b>刹车强度 ${f(result.before.left.strength,1)} → ${f(plan.metrics.left.strength,1)}</b><small class="suggest-sub">${leftSub}</small></div>
        <div class="suggest-side is-right"><span>右侧 · ${rightName}（希望不蹭/微蹭）</span><b>刹车强度 ${f(result.before.right.strength,1)} → ${f(plan.metrics.right.strength,1)}</b><small class="suggest-sub">${rightSub}</small></div>
      </div>
      <div class="suggest-spec-grid">
        <div class="suggest-spec-box"><h3>刹车海绵设定（位置 · 长度 · 薄厚）</h3>${renderSpecRows(plan.structured.brakes)}</div>
        <div class="suggest-spec-box"><h3>蛙腿导轮设定（有无 · 规格 · 距轴位置）</h3>${renderSpecRows(plan.structured.frogs)}</div>
      </div>
      <p class="suggest-reason"><span>${plan.structured.reason}</span><span class="hint">${statsText}</span></p>
      <div class="suggest-actions">
        <div class="suggest-changes"><span class="hint">相对原车况调整：</span>${chipsHtml}</div>
        <div class="suggest-actions-btns">
          <button type="button" class="suggest-apply" data-action="open-blueprint">平地细节图</button>
          <button type="button" class="suggest-revert" data-action="revert-suggest">恢复建议前</button>
          <button type="button" class="suggest-close" data-action="close-suggest">收起面板</button>
        </div>
      </div>`;
    dom.suggestCard.hidden=false;
    if(dom.blueprintModal&&!dom.blueprintModal.hidden)openBlueprintModal(plan.rank);
  }
  function applySuggestedPlan(rank){
    if(!suggestionState)return;
    const plan=suggestionState.result.top3.find(p=>p.rank===rank)||suggestionState.result.top3[0];
    if(!plan)return;
    suggestionState.selectedRank=plan.rank;
    copyVehicleSetup(plan.cfg,slots.A);
    if(slots.B)copyVehicleSetup(plan.cfg,slots.B);
    applyConfigToForm(slots[activeSlot]);
    cameraKey=null;
    const r=activePlayRange(activeSlot);
    dom.position.value=String(r.min);
    update();
    renderSuggestionCard();
    dom.dragStatus.textContent=`已应用 Top ${plan.rank} 设定（${plan.tag}）`;
  }
  function runSuggestion(){
    stop();
    if(!compareMode||compareKind!=='ramps'||compareView!=='split'){
      compareKind='ramps';
      compareView='split';
      if(!compareMode){
        if((slots.A.terrainId||'curve')==='curve'){
          slots.A.terrainId='super-ba';
          applyConfigToForm(slots.A);
        }
        toggleCompareMode();
        if(slots.B&&(slots.A.terrainId==='super-ba')&&(slots.B.terrainId==='super-ba'||slots.B.terrainId==='curve')){
          slots.B.terrainId='bank-45';
        }
      }else{
        const other=activeSlot==='A'?'B':'A';
        if(!slots[other])slots[other]=M.clone(slots[activeSlot]);
        copyVehicleSetup(slots[activeSlot],slots[other]);
        if(M.diffTerrains(slots.A,slots.B).length===0){
          const alt=M.OBSTACLES.find(o=>o.id!==(slots[activeSlot].terrainId||'curve'));
          if(alt)slots[other].terrainId=alt.id;
        }
        slots[other].position=M.syncPositionAcrossTerrains(slots[activeSlot],slots[other]);
        cameraKey=null;
        update();
      }
    }
    const backupA=M.clone(slots.A),backupB=slots.B?M.clone(slots.B):null;
    dom.suggestBtn.disabled=true;
    dom.suggestBtn.textContent='遍历计算中…';
    setTimeout(()=>{
      try{
        const res=M.suggestBrakeFrogSetup(slots.A,slots.B);
        suggestionState={result:res,selectedRank:1,backupA,backupB};
        applySuggestedPlan(1);
      }finally{
        dom.suggestBtn.disabled=false;
        dom.suggestBtn.textContent='设定建议';
      }
    },16);
  }
  dom.suggestBtn.addEventListener('click',runSuggestion);
  dom.suggestCard.addEventListener('click',e=>{
    const rankBtn=e.target&&e.target.closest('[data-suggest-rank]');
    if(rankBtn){
      const rank=Number(rankBtn.getAttribute('data-suggest-rank'));
      applySuggestedPlan(rank);
      openBlueprintModal(rank);
      return;
    }
    const btn=e.target&&e.target.closest('[data-action]');
    if(!btn)return;
    const action=btn.getAttribute('data-action');
    if(action==='open-blueprint'){
      openBlueprintModal(suggestionState?suggestionState.selectedRank:1);
      return;
    }
    if(action==='close-suggest'){
      dom.suggestCard.hidden=true;
      return;
    }
    if(action==='swap-and-resuggest'&&compareMode&&slots.A&&slots.B){
      const tmp=slots.A;slots.A=slots.B;slots.B=tmp;
      applyConfigToForm(slots[activeSlot]);
      cameraKey=null;
      update();
      runSuggestion();
      return;
    }
    if(action==='revert-suggest'&&suggestionState){
      slots.A=M.clone(suggestionState.backupA);
      slots.B=suggestionState.backupB?M.clone(suggestionState.backupB):null;
      applyConfigToForm(slots[activeSlot]);
      cameraKey=null;
      hideSuggestion();
      update();
      dom.dragStatus.textContent='已恢复建议前设定';
    }
  });
  if(dom.blueprintTabs){
    dom.blueprintTabs.addEventListener('click',e=>{
      const btn=e.target&&e.target.closest('[data-blueprint-rank]');
      if(!btn)return;
      const rank=Number(btn.getAttribute('data-blueprint-rank'));
      applySuggestedPlan(rank);
      openBlueprintModal(rank);
    });
  }
  if(dom.blueprintClose)dom.blueprintClose.addEventListener('click',closeBlueprintModal);
  if(dom.blueprintModal)dom.blueprintModal.addEventListener('click',e=>{if(e.target===dom.blueprintModal)closeBlueprintModal();});
  if(dom.blueprintExport){
    dom.blueprintExport.addEventListener('click',()=>{
      if(!dom.blueprintSvg||!dom.blueprintSvg.childNodes.length)return;
      const svg=dom.blueprintSvg.cloneNode(true);svg.setAttribute('xmlns',ns);
      svg.setAttribute('width','960');svg.setAttribute('height','500');
      svg.setAttribute('style','font-family:Arial,Microsoft YaHei,sans-serif;background:#fff');
      const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'});
      const url=URL.createObjectURL(blob);const a=document.createElement('a');
      a.href=url;a.download=`frog-leg-blueprint-top${suggestionState?suggestionState.selectedRank:1}.svg`;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
  }
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&dom.blueprintModal&&!dom.blueprintModal.hidden)closeBlueprintModal();});
  $('reset').addEventListener('click',()=>{stop();hideSuggestion();setDefaults();});
  dom.compareToggle.addEventListener('click',()=>{if(compareMode)hideSuggestion();toggleCompareMode();});
  dom.kindBtnCars.addEventListener('click',()=>setCompareKind('cars'));
  dom.kindBtnRamps.addEventListener('click',()=>setCompareKind('ramps'));
  dom.slotBtnA.addEventListener('click',()=>{stop();setActiveSlot('A');});
  dom.slotBtnB.addEventListener('click',()=>{stop();setActiveSlot('B');});
  dom.figureA.addEventListener('click',()=>{if(compareMode&&compareView==='split'&&activeSlot!=='A'){stop();setActiveSlot('A');}});
  dom.figureB.addEventListener('click',()=>{if(compareMode&&compareView==='split'&&activeSlot!=='B'){stop();setActiveSlot('B');}});
  dom.viewBtnSplit.addEventListener('click',()=>{compareView='split';hoverState=null;cameraKey=null;renderAll();});
  dom.viewBtnOverlay.addEventListener('click',()=>{compareView='overlay';hoverState=null;cameraKey=null;renderAll();});
  dom.compareCopy.addEventListener('click',()=>{
    if(!compareMode)return;
    const other=activeSlot==='A'?'B':'A';
    slots[other]=M.clone(slots[activeSlot]);
    cameraKey=null;
    update();
  });
  dom.compareSwap.addEventListener('click',()=>{
    if(!compareMode)return;
    hideSuggestion();
    const tmp=slots.A;slots.A=slots.B;slots.B=tmp;
    applyConfigToForm(slots[activeSlot]);
    cameraKey=null;
    update();
  });
  $('export').addEventListener('click',()=>{
    if(!last)return;
    const targetSvg=compareMode&&compareView==='split'&&activeSlot==='B'?dom.svgB:dom.svg;
    const svg=targetSvg.cloneNode(true);svg.setAttribute('xmlns',ns);const rect=targetSvg.getBoundingClientRect();
    svg.setAttribute('width',Math.round(rect.width));svg.setAttribute('height',Math.round(rect.height));
    svg.setAttribute('style','font-family:Arial,Microsoft YaHei,sans-serif;background:#fff');
    const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'});
    const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='frog-leg-contact.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });

  const ro=new ResizeObserver(()=>{cancelAnimationFrame(resize);resize=requestAnimationFrame(()=>{if(last)renderAll();});});
  ro.observe(dom.svg);
  ro.observe(dom.svgB);
  window.addEventListener('blur',hideLoupe);
  window.addEventListener('scroll',hideLoupe,{passive:true});
  window.addEventListener('resize',hideLoupe);

  window.getRampSimulation=()=>last?M.clone({cfg:last.cfg,pose:last.pose,wheels:last.wheels,segments:last.segments,polygons:last.polygons,minimumGap:last.minimumGap,camera,compareMode,compareKind,activeSlot,compareView,playSpeed}):null;
  setDefaults();
})();
