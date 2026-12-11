(function(root) {
  'use strict';
  const D2R = Math.PI / 180;
  const BANK45_R = 643.184505;
  const BANK45_ARC_DEG = (190 / BANK45_R) / D2R;
  const PRESETS = [{id:'flat',name:'平地',ratio:Infinity},{id:'80',name:'小曲率',ratio:80},{id:'30',name:'中小曲率',ratio:30},{id:'6',name:'中大曲率',ratio:6},{id:'1.8',name:'大曲率',ratio:1.8}];
  const OBSTACLES = [
    {
      id:'curve',
      name:'自由曲率',
      desc:'平地接凹圆弧，连续调节曲率 κ',
      defaultPosition:0,
      positionRange:{min:-2.0,max:2.0},
      focusX:0
    },
    {
      id:'super-ba',
      name:'超级BA',
      desc:'先 -2° 折角下坡 12 cm，再相对 +14° 折角上坡 20 cm（绝对 +12°）',
      defaultPosition:1.5,
      positionRange:{min:-2.0,max:4.5},
      focusX:120*Math.cos(-2*D2R),
      segments:[
        {deltaDeg:-2,length:120,label:'折角 -2°'},
        {deltaDeg:14,length:200,label:'折角 +14°',endLabel:'坡面 20 cm'}
      ]
    },
    {
      id:'bank-45',
      name:'45°坡弯',
      desc:'平直引导 15.4 cm + 凹圆弧过渡 19.0 cm（坡面总长 34.4 cm，水平投影约 33.8–34.1 cm，垂直高度 2.786 cm），曲率半径 R ≈ 643.2 mm（κ ≈ 0.001555 mm⁻¹），弧度 0.2954 rad、最大倾角 +16.93°',
      defaultPosition:0.8,
      positionRange:{min:-2.2,max:4.2},
      curvature:1/BANK45_R,
      angleDeg:BANK45_ARC_DEG,
      flatLead:154
    }
  ];
  // Permanent front/rear assemblies own their trays. Optional rollers do not
  // drive tray positions. Assembly offsets and roller coordinates are separate.
  const TRAY_THICKNESS = 1.5;
  const BRAKE_WIDTH = 55;
  const BRAKE_COMPRESSION = 0.5;
  const TRAYS = [
    {id:'front',name:'前托板',offset:4.4,length:35,baseHeight:2.25,thickness:TRAY_THICKNESS},
    {id:'rear',name:'后托板',offset:26.6,length:50,baseHeight:2.15,thickness:TRAY_THICKNESS}
  ];
  const DEFAULTS = {
    terrainId:'curve',
    wheelDiameter:22.8, wheelbase:80, frameDrop:9.9, curvature:1/(6*80), position:0,
    mounts:[
      {id:'front',name:'前托板',lift:0,length:35},
      {id:'rear',name:'后托板',lift:0,length:50}
    ],
    frogs:[
      {id:'front',name:'前蛙腿',enabled:true,axleDist:31,diameter:8,preset:'8'},
      {id:'waist',name:'腰部蛙腿',enabled:true,axleDist:30.6,diameter:8,preset:'8'},
      {id:'rear',name:'后蛙腿',enabled:false,axleDist:46,diameter:8,preset:'8'}
    ],
    brakes:[
      {id:'front',name:'前刹车海绵',enabled:false,thickness:2,thin:.3,length:14,dx:0},
      {id:'rear',name:'后刹车海绵',enabled:false,thickness:2,thin:.3,length:14,dx:0}
    ]
  };
  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
  function trayIdForFrog(id) { return id === 'front' ? 'front' : 'rear'; }
  function frogX(f, cfg) {
    const L = Number.isFinite(cfg?.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    const dist = Number.isFinite(f.axleDist) ? f.axleDist : 0;
    return f.id === 'front' ? L / 2 + dist : -L / 2 - dist;
  }
  function axleDistFromX(id, x, cfg) {
    const L = Number.isFinite(cfg?.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    return id === 'front' ? x - L / 2 : -L / 2 - x;
  }
  function obstacleFor(cfg) {
    const id = cfg?.terrainId || 'curve';
    return OBSTACLES.find(o => o.id === id) || OBSTACLES[0];
  }
  function vehicleReaches(cfg) {
    const L = Number.isFinite(cfg?.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    const r = (Number.isFinite(cfg?.wheelDiameter) ? cfg.wheelDiameter : DEFAULTS.wheelDiameter) / 2;
    let front = L / 2 + r, rear = L / 2 + r;
    if (cfg && cfg.mounts && cfg.frogs) {
      const mountedTrays = trays(cfg);
      for (const t of mountedTrays) {
        if (t.right > front) front = t.right;
        if (-t.left > rear) rear = -t.left;
      }
      for (const f of cfg.frogs) {
        if (!f.enabled) continue;
        const fx = frogX(f, cfg), fr = (Number.isFinite(f.diameter) ? f.diameter : 8) / 2;
        if (fx + fr > front) front = fx + fr;
        if (-(fx - fr) > rear) rear = -(fx - fr);
      }
    }
    return { front, rear, L };
  }
  function flatToFlatRange(cfg, opts = {}) {
    const pad = Number.isFinite(opts.pad) ? opts.pad : 14;
    const obs = obstacleFor(cfg);
    const { front, rear, L } = vehicleReaches(cfg);
    if (!obs.segments) {
      const t = terrain(cfg);
      const min = -(front + pad) / L;
      const max = Number.isFinite(t.R) && t.endX <= 700
        ? (t.endX + rear * t.cs + pad) / L
        : (rear + pad) / L;
      return { min, max };
    }
    const t = terrain(cfg);
    const lastPiece = t.pieces[t.pieces.length - 1];
    const lastVert = t.vertices[t.vertices.length - 1] || { x: 0 };
    const focusX = Number.isFinite(obs.focusX) ? obs.focusX : lastVert.x;
    const canFocusFlat = opts.focusOnly && (focusX - front - rear - 2 * pad > 0);
    const startX = canFocusFlat ? focusX : 0;
    const min = (startX - front - pad) / L;
    const max = (lastVert.x + rear * lastPiece.cs + pad) / L;
    return { min, max };
  }
  function positionRange(cfg) {
    const obs = obstacleFor(cfg);
    const base = obs.positionRange || { min: -2.0, max: 2.0 };
    const f2f = flatToFlatRange(cfg);
    return {
      min: Math.min(base.min, Math.floor(f2f.min * 10) / 10 - 3.5),
      max: Math.max(base.max, Math.ceil(f2f.max * 10) / 10 + 3.5)
    };
  }
  function playRange(cfg, targetSpan) {
    const obs = obstacleFor(cfg);
    const hasSegments = Boolean(obs.segments);
    const fullF2f = flatToFlatRange(cfg, { focusOnly: false });
    const focusF2f = hasSegments ? flatToFlatRange(cfg, { focusOnly: true }) : fullF2f;
    if (!Number.isFinite(targetSpan) || targetSpan <= 0) {
      return { min: fullF2f.min, max: fullF2f.max };
    }
    // If comparing against a shorter ramp, trim to the focus flat-to-flat window when it fits better.
    const chosen = (hasSegments && targetSpan < fullF2f.max - fullF2f.min - 0.1) ? focusF2f : fullF2f;
    const chosenSpan = chosen.max - chosen.min;
    if (chosenSpan >= targetSpan - 1e-6) {
      return { min: chosen.min, max: chosen.max };
    }
    const extra = targetSpan - chosenSpan;
    // Keep start & end in flat-running by extending symmetrically onto the straight approach and exit.
    return { min: chosen.min - extra / 2, max: chosen.max + extra / 2 };
  }
  function comparePlayRanges(cfgA, cfgB) {
    const fA = flatToFlatRange(cfgA, { focusOnly: false });
    const fB = flatToFlatRange(cfgB, { focusOnly: false });
    const cA = obstacleFor(cfgA).segments ? flatToFlatRange(cfgA, { focusOnly: true }) : fA;
    const cB = obstacleFor(cfgB).segments ? flatToFlatRange(cfgB, { focusOnly: true }) : fB;
    const spanA = fA.max - fA.min, spanB = fB.max - fB.min;
    const minNeededA = cA.max - cA.min, minNeededB = cB.max - cB.min;
    // Target span is large enough that BOTH ramps start and end in flat-running,
    // while trimming redundant flat-running on the longer polyline obstacle when possible.
    const targetSpan = Math.max(Math.min(spanA, spanB), minNeededA, minNeededB);
    const rA = playRange(cfgA, targetSpan);
    const rB = playRange(cfgB, targetSpan);
    const finalSpan = Math.max(rA.max - rA.min, rB.max - rB.min);
    return { A: playRange(cfgA, finalSpan), B: playRange(cfgB, finalSpan), span: finalSpan };
  }
  function brakeBounds(side, cfg) {
    const L = Number.isFinite(cfg?.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    const rMain = (Number.isFinite(cfg?.wheelDiameter) ? cfg.wheelDiameter : DEFAULTS.wheelDiameter) / 2;
    const tr = trays(cfg).find(t => t.id === side);
    if (!tr) return { minX: 0, maxX: 0, span: 0, trayCenter: 0 };
    const minX = side === 'front' ? Math.max(tr.left, L / 2 + rMain) : tr.left;
    const maxX = side === 'front' ? tr.right : Math.min(tr.right, -L / 2 - rMain);
    return { minX, maxX, span: Math.max(0, maxX - minX), trayCenter: (tr.left + tr.right) / 2, tray: tr };
  }
  function brakeDxBounds(side, length, cfg) {
    const b = brakeBounds(side, cfg);
    const len = Number.isFinite(length) ? length : 0;
    const min = b.minX + len / 2 - b.trayCenter;
    const max = b.maxX - len / 2 - b.trayCenter;
    return { ...b, min, max, valid: len > 0 && len <= b.span + 1e-6 && min <= max + 1e-6 };
  }
  function brakeEdgeDist(b, cfg) {
    const bb = brakeBounds(b.id, cfg);
    const tr = bb.tray;
    if (!tr) return 0;
    const cx = bb.trayCenter + (Number.isFinite(b.dx) ? b.dx : 0);
    const len = Number.isFinite(b.length) ? b.length : 0;
    return b.id === 'front' ? tr.right - (cx + len / 2) : (cx - len / 2) - tr.left;
  }
  function brakeDxFromEdgeDist(side, edgeDist, length, cfg) {
    const bb = brakeBounds(side, cfg);
    const tr = bb.tray;
    if (!tr) return 0;
    const ed = Number.isFinite(edgeDist) ? edgeDist : 0;
    const len = Number.isFinite(length) ? length : 0;
    return side === 'front' ? tr.right - ed - len / 2 - bb.trayCenter : tr.left + ed + len / 2 - bb.trayCenter;
  }
  function brakeEdgeDistBounds(side, length, cfg) {
    const bx = brakeDxBounds(side, length, cfg);
    const tr = bx.tray;
    if (!tr || !bx.valid) return { ...bx, minEdge: 0, maxEdge: 0 };
    const e1 = side === 'front' ? tr.right - (bx.trayCenter + bx.max + length / 2) : (bx.trayCenter + bx.min - length / 2) - tr.left;
    const e2 = side === 'front' ? tr.right - (bx.trayCenter + bx.min + length / 2) : (bx.trayCenter + bx.max - length / 2) - tr.left;
    return { ...bx, minEdge: Math.max(0, Math.min(e1, e2)), maxEdge: Math.max(0, Math.max(e1, e2)) };
  }
  function frogAxleDistBounds(id, diameter, cfg) {
    const L = Number.isFinite(cfg?.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    const rMain = (Number.isFinite(cfg?.wheelDiameter) ? cfg.wheelDiameter : DEFAULTS.wheelDiameter) / 2;
    const rf = (Number.isFinite(diameter) ? diameter : 8) / 2;
    const tr = trays(cfg).find(t => t.id === trayIdForFrog(id));
    if (!tr) return { min: 0, max: 0, valid: false };
    if (id === 'front') {
      const minX = Math.max(tr.left + rf, L / 2 + rMain + rf);
      const maxX = tr.right - rf;
      return { min: minX - L / 2, max: maxX - L / 2, valid: maxX >= minX - 1e-6, tray: tr };
    }
    const minX = tr.left + rf;
    const maxX = Math.min(tr.right - rf, -L / 2 - rMain - rf);
    return { min: -L / 2 - maxX, max: -L / 2 - minX, valid: maxX >= minX - 1e-6, tray: tr };
  }
  function validate(cfg) {
    const errors=[];
    const range=positionRange(cfg);
    function inRange(v,lo,hi,label) {if(!Number.isFinite(v)||v<lo||v>hi)errors.push(`${label}须在 ${lo}–${hi} mm 之间`);}
    inRange(cfg.wheelDiameter,5,60,'主轮外径');inRange(cfg.wheelbase,40,200,'轴距');inRange(cfg.frameDrop,0,40,'底盘下缘距离');
    if((cfg.terrainId||'curve')==='curve'&&(!Number.isFinite(cfg.curvature)||cfg.curvature<0||cfg.curvature>1))errors.push('曲率 κ 须在 0–1 mm⁻¹ 之间（0 为平地）');
    if(!Number.isFinite(cfg.position)||cfg.position<range.min-1e-6||cfg.position>range.max+1e-6)errors.push('沿坡位置超出范围');
    for(const a of cfg.mounts||[]){inRange(a.lift,-20,40,a.name+'抬高');inRange(a.length,4,120,a.name+'长度');}
    for(const f of cfg.frogs){
      if(!f.enabled)continue;
      inRange(f.diameter,1,60,f.name+'直径');
      const fb=frogAxleDistBounds(f.id,f.diameter,cfg);
      if(!fb.valid){
        errors.push(`${f.name}尺寸过大，无法在${fb.tray?.name||'托板'}内避开主轮安装`);
      }else if(!Number.isFinite(f.axleDist)||f.axleDist<fb.min-0.05||f.axleDist>fb.max+0.05){
        errors.push(`${f.name}超出${fb.tray.name}范围或与主轮干涉（允许距轴 ${fb.min.toFixed(1)}–${fb.max.toFixed(1)} mm）`);
      }
    }
    const waistF=(cfg.frogs||[]).find(f=>f.id==='waist'),rearF=(cfg.frogs||[]).find(f=>f.id==='rear');
    if(waistF?.enabled&&rearF?.enabled){
      const minSep=(waistF.diameter+rearF.diameter)/2-0.05;
      if(Math.abs(frogX(waistF,cfg)-frogX(rearF,cfg))<minSep){
        errors.push('腰部蛙腿与后蛙腿在后托板上位置重叠');
      }
    }
    for(const b of cfg.brakes||[])if(b.enabled){
      if(![1,2,3].includes(b.thickness))errors.push(b.name+'厚端请选择 1、2 或 3 mm');
      inRange(b.thin,0,b.thickness,b.name+'薄端');
      const bb=brakeDxBounds(b.id,b.length,cfg);
      if(!Number.isFinite(b.length)||b.length<1||b.length>bb.span+0.05){
        errors.push(`${b.name}长度须在 1–${Math.max(1,Math.floor(bb.span*10)/10)} mm 之间（受${bb.tray.name}与主轮间隙限制）`);
      }else if(!Number.isFinite(b.dx)||b.dx<bb.min-0.05||b.dx>bb.max+0.05){
        const eb=brakeEdgeDistBounds(b.id,b.length,cfg);
        const edgeDesc=b.id==='front'?'前沿距前托板最前边':'后沿距尾托板最后边';
        errors.push(`${b.name}超出${bb.tray.name}范围或与主轮干涉（允许${edgeDesc} ${eb.minEdge.toFixed(1)}–${eb.maxEdge.toFixed(1)} mm）`);
      }
    }
    return errors;
  }
  function buildPolylineTerrain(obs) {
    const pieces=[];
    const vertices=[];
    const markers=[];
    // Incoming horizontal ray: (-Infinity, 0] at 0 deg
    pieces.push({ax:-Infinity,az:0,bx:0,bz:0,angle:0,sn:0,cs:1,slope:0,nx:0,nz:1,rayStart:true,rayEnd:false});
    let x=0,z=0,angleDeg=0;
    const segs=obs.segments||[];
    for(let i=0;i<segs.length;i++){
      const s=segs[i];
      vertices.push({x,z,label:s.label||''});
      markers.push({x,z,label:s.label||''});
      angleDeg+=s.deltaDeg;
      const angle=angleDeg*D2R,sn=Math.sin(angle),cs=Math.cos(angle),slope=Math.tan(angle);
      const nx=-sn,nz=cs;
      const endX=x+s.length*cs,endZ=z+s.length*sn;
      const isLast=i===segs.length-1;
      pieces.push({ax:x,az:z,bx:isLast?Infinity:endX,bz:isLast?Infinity:endZ,endX,endZ,length:s.length,angle,angleDeg,sn,cs,slope,nx,nz,rayStart:false,rayEnd:isLast});
      if(s.endLabel)markers.push({x:endX,z:endZ,label:s.endLabel});
      x=endX;z=endZ;
    }
    return {kind:'polyline',id:obs.id,name:obs.name,desc:obs.desc,R:Infinity,curvature:0,pieces,vertices,markers};
  }
  function terrain(cfg) {
    const obs=obstacleFor(cfg);
    if(obs.segments)return buildPolylineTerrain(obs);
    const curvature=Number.isFinite(obs.curvature)?obs.curvature:cfg.curvature;
    const R=curvature===0?Infinity:1/curvature;
    const angleDeg=Number.isFinite(obs.angleDeg)?obs.angleDeg:55;
    const angle=angleDeg*D2R,sn=Math.sin(angle),cs=Math.cos(angle),slope=Math.tan(angle);
    const endX=Number.isFinite(R)?R*sn:Infinity,endZ=Number.isFinite(R)?R*(1-cs):0;
    const markers=obs.id!=='curve'&&Number.isFinite(R)
      ?[
          ...(Number.isFinite(obs.flatLead)&&obs.flatLead>0?[{x:-obs.flatLead,z:0,label:`平直段 -${+(obs.flatLead/10).toFixed(1)} cm`}]:[]),
          {x:0,z:0,label:'起弧 x = 0'},
          {x:endX,z:endZ,label:`坡顶 +${angleDeg.toFixed(2)}° (${(endZ/10).toFixed(2)} cm)`}
        ]
      :null;
    return {kind:'curve',id:obs.id,name:obs.name,desc:obs.desc,R,angle,angleDeg,sn,cs,slope,endX,endZ,curvature,flatLead:obs.flatLead||0,markers};
  }
  function ground(x,t) {
    if(t.kind==='polyline'){
      const pieces=t.pieces;
      for(let i=0;i<pieces.length;i++){
        const p=pieces[i];
        if(x>=p.ax&&x<=p.bx)return p.rayStart?0:p.az+(x-p.ax)*p.slope;
      }
      const last=pieces[pieces.length-1];
      return last.az+(x-last.ax)*last.slope;
    }
    if(!Number.isFinite(t.R)||x<=0)return 0;
    if(x>=t.endX)return t.endZ+(x-t.endX)*t.slope;
    return x*x/(t.R+Math.sqrt(Math.max(0,t.R*t.R-x*x)));
  }
  // Exact offset of flat -> concave circular arc -> tangent straight slope,
  // or arbitrary piecewise-linear terrain (supporting both convex and concave kinks).
  function offsetHeight(x,r,t) {
    if(t.kind==='polyline'){
      let h=-Infinity;
      const pieces=t.pieces;
      for(let i=0;i<pieces.length;i++){
        const p=pieces[i];
        const lo=p.rayStart?-Infinity:p.ax-r*p.sn;
        const hi=p.rayEnd?Infinity:p.bx-r*p.sn;
        if(x>=lo&&x<=hi){
          const zLine=(p.rayStart?0:p.az+(x-p.ax)*p.slope)+r/p.cs;
          if(zLine>h)h=zLine;
        }
      }
      if(r>0){
        const verts=t.vertices;
        for(let i=0;i<verts.length;i++){
          const v=verts[i],dx=x-v.x;
          if(dx>=-r&&dx<=r){
            const zArc=v.z+Math.sqrt(Math.max(0,r*r-dx*dx));
            if(zArc>h)h=zArc;
          }
        }
      }
      return h;
    }
    if(!Number.isFinite(t.R))return r;
    // For very tight radii (R <= wheel radius), the inward circular offset
    // disappears and the flat/straight-slope offsets form the envelope.
    if(r>=t.R)return Math.max(r,t.endZ+(x-t.endX)*t.slope+r/t.cs);
    if(x<=0)return r;
    const inner=t.R-r;
    if(x>=inner*t.sn)return t.endZ+(x-t.endX)*t.slope+r/t.cs;
    return (2*t.R*r-r*r+x*x)/(t.R+Math.sqrt(Math.max(0,inner*inner-x*x)));
  }
  function nearest(x,z,t) {
    if(t.kind==='polyline'){
      let bestX=0,bestZ=0,bestNx=0,bestNz=1,bestD2=Infinity;
      const pieces=t.pieces;
      for(let i=0;i<pieces.length;i++){
        const p=pieces[i];
        let qx,qz,nx=p.nx,nz=p.nz;
        if(p.rayStart){
          qx=x<p.bx?x:p.bx;qz=0;
          if(x>p.bx){const dx=x-qx,dd2=dx*dx+z*z;if(dd2>1e-18){const inv=1/Math.sqrt(dd2);nx=dx*inv;nz=z*inv;}}
        }else{
          const proj=(x-p.ax)*p.cs+(z-p.az)*p.sn;
          const u=p.rayEnd?(proj>0?proj:0):clamp(proj,0,p.length);
          qx=p.ax+u*p.cs;qz=p.az+u*p.sn;
          if((u<=1e-9&&proj<0)||(!p.rayEnd&&u>=p.length-1e-9&&proj>p.length)){
            const dx=x-qx,dz=z-qz,dd2=dx*dx+dz*dz;
            if(dd2>1e-18){const inv=1/Math.sqrt(dd2);nx=dx*inv;nz=dz*inv;}
          }
        }
        const dx=x-qx,dz=z-qz,d2=dx*dx+dz*dz;
        if(d2<bestD2){bestD2=d2;bestX=qx;bestZ=qz;bestNx=nx;bestNz=nz;}
      }
      const bestD=Math.sqrt(bestD2);
      return {x:bestX,z:bestZ,nx:bestNx,nz:bestNz,distance:(z>=ground(x,t)?1:-1)*bestD};
    }
    if(!Number.isFinite(t.R))return {x,z:0,nx:0,nz:1,distance:z};
    const q0x=x<0?x:0;
    let bestX=q0x,bestZ=0,bestNx=0,bestNz=1;
    let bestD2=(x-q0x)*(x-q0x)+z*z;
    const angle=clamp(Math.atan2(x,t.R-z),0,t.angle);
    const sa=Math.sin(angle),ca=Math.cos(angle);
    const q1x=t.R*sa,q1z=t.R*(1-ca);
    const d1=(x-q1x)*(x-q1x)+(z-q1z)*(z-q1z);
    if(d1<bestD2){bestD2=d1;bestX=q1x;bestZ=q1z;bestNx=-sa;bestNz=ca;}
    const proj=(x-t.endX)*t.cs+(z-t.endZ)*t.sn;
    const u=proj>0?proj:0;
    const q2x=t.endX+u*t.cs,q2z=t.endZ+u*t.sn;
    const d2=(x-q2x)*(x-q2x)+(z-q2z)*(z-q2z);
    if(d2<bestD2){bestD2=d2;bestX=q2x;bestZ=q2z;bestNx=-t.sn;bestNz=t.cs;}
    const d=Math.sqrt(bestD2);
    return {x:bestX,z:bestZ,nx:bestNx,nz:bestNz,distance:(z>=ground(x,t)?1:-1)*d};
  }
  function trays(cfg){
    const L=Number.isFinite(cfg.wheelbase)?cfg.wheelbase:DEFAULTS.wheelbase;
    const frameBottom=-(Number.isFinite(cfg.frameDrop)?cfg.frameDrop:DEFAULTS.frameDrop);
    return TRAYS.map(base=>{
      const mount=(cfg.mounts||[]).find(a=>a.id===base.id)||{};
      const lift=Number.isFinite(mount.lift)?mount.lift:0;
      const length=Number.isFinite(mount.length)?mount.length:base.length;
      const thickness=base.thickness;
      const bottom=frameBottom+base.baseHeight+lift;
      const top=bottom+thickness;
      const z=bottom+thickness/2;
      let left,right;
      if(base.id==='front'){
        // Front tray length: horizontal distance from front axle (+L/2) to frontmost edge.
        right=L/2+length;
        left=Math.max(L/2,Math.min(L/2+base.offset,right-4));
      }else{
        // Rear tray length: horizontal distance from rear axle (-L/2) to rearmost edge.
        left=-L/2-length;
        right=Math.min(-L/2,Math.max(-L/2-base.offset,left+4));
      }
      return {...base,left,right,top,bottom,z,lift,length,thickness};
    });
  }
  function geometry(cfg) {
    const L=cfg.wheelbase,r=cfg.wheelDiameter/2;
    const mountedTrays=trays(cfg);
    const frogZ=f=>mountedTrays.find(tr=>tr.id===trayIdForFrog(f.id)).z;
    const wheels=[{id:'rear-main',name:'后主轮',kind:'main',x:-L/2,z:0,r},{id:'front-main',name:'前主轮',kind:'main',x:L/2,z:0,r}];
    for(const f of cfg.frogs)if(f.enabled)wheels.push({...f,x:frogX(f,cfg),z:frogZ(f),kind:'frog',r:f.diameter/2});
    const segments=[],polygons=[];
    function seg(id,name,ax,az,bx,bz,radius,type){segments.push({id,name,a:{x:ax,z:az},b:{x:bx,z:bz},r:radius,type});}
    seg('frame-top','车架上缘',-L/2,2,L/2,2,.30,'frame');
    seg('frame-bottom','车架底边',-L/2,-cfg.frameDrop,L/2,-cfg.frameDrop,.30,'frame');
    seg('frame-rear','车架尾端',-L/2,-cfg.frameDrop,-L/2,2,.30,'frame');
    seg('frame-front','车架前端',L/2,-cfg.frameDrop,L/2,2,.30,'frame');
    for(const tray of mountedTrays){
      const top=tray.z+tray.thickness/2,bottom=tray.z-tray.thickness/2;
      polygons.push({...tray,id:'tray-'+tray.id,type:'tray',vertices:[{x:tray.left,z:top},{x:tray.right,z:top},{x:tray.right,z:bottom},{x:tray.left,z:bottom}]});
      const anchor=tray.id==='front'?L/2:-L/2,inner=tray.id==='front'?tray.left:tray.right;
      seg(`${tray.id}-tray-stem`,`${tray.name}竖支架`,anchor,2,anchor,tray.z,.4,'trayMount');
      seg(`${tray.id}-tray-link`,`${tray.name}连接杆`,anchor,tray.z,inner,tray.z,.4,'trayMount');
    }
    for(const b of cfg.brakes||[])if(b.enabled){
      const tray=mountedTrays.find(t=>t.id===b.id),cx=(tray.left+tray.right)/2+b.dx,top=tray.z-tray.thickness/2,left=cx-b.length/2,right=cx+b.length/2;
      const leftT=b.id==='front'?b.thickness:b.thin,rightT=b.id==='front'?b.thin:b.thickness;
      polygons.push({id:'brake-'+b.id,name:b.name,type:'brake',side:b.id,thickness:b.thickness,thin:b.thin,dx:b.dx,vertices:[{x:left,z:top},{x:right,z:top},{x:right,z:top-rightT},{x:left,z:top-leftT}],bonded:left>=tray.left-1e-7&&right<=tray.right+1e-7});
    }
    const supports=wheels.map(w=>({x:w.x,z:w.z,r:w.r,id:w.id}));
    const dense=Boolean(obstacleFor(cfg).segments);
    for(const s of segments){
      if(dense&&s.id!=='frame-top'&&s.type!=='trayMount'){
        const len=Math.hypot(s.b.x-s.a.x,s.b.z-s.a.z),steps=Math.max(1,Math.min(24,Math.ceil(len/4)));
        for(let i=0;i<=steps;i++)supports.push({x:s.a.x+(s.b.x-s.a.x)*i/steps,z:s.a.z+(s.b.z-s.a.z)*i/steps,r:s.r,id:s.id});
      }else{
        for(const p of [s.a,s.b])supports.push({...p,r:s.r,id:s.id});
      }
    }
    for(const poly of polygons){
      if(dense){
        for(let j=0;j<poly.vertices.length;j++){
          const a=poly.vertices[j],b=poly.vertices[(j+1)%poly.vertices.length];
          const len=Math.hypot(b.x-a.x,b.z-a.z),steps=j===2?Math.max(1,Math.min(16,Math.ceil(len/3))):1;
          for(let i=0;i<steps;i++)supports.push({x:a.x+(b.x-a.x)*i/steps,z:a.z+(b.z-a.z)*i/steps,r:0,id:poly.id});
        }
      }else{
        for(const p of poly.vertices)supports.push({...p,r:0,id:poly.id});
      }
    }
    return {wheels,segments,polygons,supports,L};
  }
  function transform(p,pose){const c=Math.cos(pose.theta),s=Math.sin(pose.theta);return {x:pose.x+c*p.x-s*p.z,z:pose.z+s*p.x+c*p.z};}
  function solvePoseFast(supports, xRef, t, minA, maxA, count, gsSteps) {
    const nSup = supports.length;
    const height = theta => {
      const c = Math.cos(theta), s = Math.sin(theta);
      let h = -Infinity;
      for (let j = 0; j < nSup; j++) {
        const p = supports[j];
        const v = offsetHeight(xRef + c * p.x - s * p.z, p.r, t) - (s * p.x + c * p.z);
        if (v > h) h = v;
      }
      return h;
    };
    const step = (maxA - minA) / count;
    let best = 0, bestH = Infinity;
    for (let i = 0; i <= count; i++) {
      const h = height(minA + i * step);
      if (h < bestH) { best = i; bestH = h; }
    }
    let lo = minA + Math.max(0, best - 2) * step;
    let hi = minA + Math.min(count, best + 2) * step;
    const gr = 0.6180339887498949;
    let a = hi - gr * (hi - lo), b = lo + gr * (hi - lo);
    let ha = height(a), hb = height(b);
    for (let i = 0; i < gsSteps; i++) {
      if (ha < hb) {
        hi = b; b = a; hb = ha;
        a = hi - gr * (hi - lo); ha = height(a);
      } else {
        lo = a; a = b; ha = hb;
        b = lo + gr * (hi - lo); hb = height(b);
      }
    }
    let theta = (lo + hi) * 0.5;
    if (Math.abs(theta) < 1e-10) theta = 0;
    return { x: xRef, z: height(theta), theta, hitEdge: best === 0 || best === count };
  }
  function solve(cfg) {
    const errors=validate(cfg);if(errors.length)return {errors};
    const t=terrain(cfg),geo=geometry(cfg),xRef=cfg.position*cfg.wheelbase;
    const pSolved=solvePoseFast(geo.supports,xRef,t,-75*D2R,75*D2R,180,28);
    const theta=pSolved.theta,pose={x:pSolved.x,z:pSolved.z,theta};
    const tol=.002;
    function sample(local,r){const center=transform(local,pose),contact=nearest(center.x,center.z,t);return {...center,r,gap:contact.distance-r,contact};}
    const wheels=geo.wheels.map(w=>{const a=sample(w,w.r);return {...w,cx:a.x,cz:a.z,gap:Math.max(0,a.gap),rawGap:a.gap,contact:a.contact,touching:a.gap<=tol};});
    const segments=geo.segments.map(s=>{
      let best=null;
      for(let i=0;i<=24;i++){
        const a=sample({x:s.a.x+(s.b.x-s.a.x)*i/24,z:s.a.z+(s.b.z-s.a.z)*i/24},s.r);
        if(!best||a.gap<best.gap)best=a;
      }
      return {...s,wa:transform(s.a,pose),wb:transform(s.b,pose),gap:Math.max(0,best.gap),rawGap:best.gap,closest:best,touching:best.gap<=tol};
    });
    const polygons=geo.polygons.map(p=>{
      let best=null;
      for(let j=0;j<p.vertices.length;j++){
        const a=p.vertices[j],b=p.vertices[(j+1)%p.vertices.length];
        for(let i=0;i<=24;i++){const point=sample({x:a.x+(b.x-a.x)*i/24,z:a.z+(b.z-a.z)*i/24},0);if(!best||point.gap<best.gap)best=point;}
      }
      return {...p,worldVertices:p.vertices.map(v=>transform(v,pose)),gap:Math.max(0,best.gap),rawGap:best.gap,closest:best,touching:best.gap<=tol};
    });
    const contacts=[...wheels.filter(w=>w.touching).map(w=>({name:w.name,kind:w.kind,contact:w.contact})),...[...segments,...polygons].filter(s=>s.touching).map(s=>({name:s.name,kind:s.type,contact:s.closest.contact}))];
    const mainGrounded=wheels.filter(w=>w.kind==='main'&&w.touching).length;
    const activeFrogs=wheels.filter(w=>w.kind==='frog'&&w.touching);
    const bodyContacts=[...segments,...polygons].filter(s=>s.touching);
    const nearLimit=Math.abs(theta)>74.8*D2R;
    return {errors:[],cfg:clone(cfg),terrain:t,geometry:geo,pose,wheels,segments,polygons,contacts,mainGrounded,activeFrogs,bodyContacts,nearLimit,minimumGap:Math.min(...wheels.map(w=>w.rawGap),...segments.map(s=>s.rawGap),...polygons.map(p=>p.rawGap))};
  }
  function worldToBodyDelta(dwx, dwz, theta) {
    const c = Math.cos(theta), s = Math.sin(theta);
    return { dx: c * dwx + s * dwz, dz: -s * dwx + c * dwz };
  }
  function pointToSegmentDist(px, pz, ax, az, bx, bz) {
    const abx = bx - ax, abz = bz - az, len2 = abx * abx + abz * abz;
    const t = len2 > 1e-12 ? clamp(((px - ax) * abx + (pz - az) * abz) / len2, 0, 1) : 0;
    return Math.hypot(px - (ax + t * abx), pz - (az + t * abz));
  }
  function pointInPolygon(px, pz, verts) {
    let inside = false;
    for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
      const xi = verts[i].x, zi = verts[i].z, xj = verts[j].x, zj = verts[j].z;
      if (((zi > pz) !== (zj > pz)) && (px < (xj - xi) * (pz - zi) / ((zj - zi) || 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }
  function pointToPolygonDist(px, pz, verts) {
    if (!verts || !verts.length) return Infinity;
    if (pointInPolygon(px, pz, verts)) return 0;
    let best = Infinity;
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i], b = verts[(i + 1) % verts.length];
      best = Math.min(best, pointToSegmentDist(px, pz, a.x, a.z, b.x, b.z));
    }
    return best;
  }
  function pickDraggable(state, wx, wz, maxWorldDist) {
    if (!state || state.errors?.length) return null;
    const candidates = [];
    for (const w of state.wheels || []) {
      if (w.kind !== 'frog') continue;
      const centerDist = Math.hypot(wx - w.cx, wz - w.cz);
      const dist = Math.max(0, centerDist - w.r);
      candidates.push({ kind: 'frog', id: w.id, name: w.name, dist, centerDist, center: { x: w.cx, z: w.cz }, radius: w.r });
    }
    for (const p of state.polygons || []) {
      if (p.type !== 'brake') continue;
      const verts = p.worldVertices || [];
      const cx = verts.reduce((s, v) => s + v.x, 0) / (verts.length || 1);
      const cz = verts.reduce((s, v) => s + v.z, 0) / (verts.length || 1);
      const dist = pointToPolygonDist(wx, wz, verts);
      candidates.push({ kind: 'brake', id: p.side, name: p.name, dist, centerDist: Math.hypot(wx - cx, wz - cz), center: { x: cx, z: cz }, vertices: verts });
    }
    let best = null;
    for (const c of candidates) {
      if (c.dist > maxWorldDist) continue;
      if (!best || c.dist < best.dist - 1e-6 || (Math.abs(c.dist - best.dist) <= 1e-6 && c.centerDist < best.centerDist)) best = c;
    }
    if (!best) return null;
    return { ...best, distance: best.dist, snapped: best.dist > 1e-6 };
  }
  function snapDragValue(kind, id, local, cfg) {
    const round1 = v => Math.round(v * 10) / 10;
    const round2 = v => Math.round(v * 100) / 100;
    const snaps = [];
    if (kind === 'brake') {
      const br = (cfg.brakes || []).find(b => b.id === id) || { length: 14 };
      const bb = brakeDxBounds(id, br.length, cfg);
      const lo = round2(bb.min), hi = round2(bb.max);
      let dx = clamp(local.dx, lo, hi);
      snaps.push('贴合托板');
      if (lo <= 0 && hi >= 0 && Math.abs(dx) <= 0.8) { dx = 0; snaps.push('托板居中'); }
      else if (Math.abs(dx - hi) <= 0.8) { dx = hi; snaps.push(id === 'front' ? '齐平前托板最前边' : '贴近内侧限位'); }
      else if (Math.abs(dx - lo) <= 0.8) { dx = lo; snaps.push(id === 'rear' ? '齐平尾托板最后边' : '贴近内侧限位'); }
      else { dx = clamp(round1(dx), lo, hi); }
      return { dx, snaps };
    }
    const fg = (cfg.frogs || []).find(f => f.id === id) || { diameter: 8 };
    const fb = frogAxleDistBounds(id, fg.diameter, cfg);
    const tray = fb.tray;
    let z = tray ? round2(tray.z) : round1(clamp(local.z, -100, 100));
    const rawDist = axleDistFromX(id, local.x, cfg);
    const lo = round2(fb.min), hi = round2(fb.max);
    let axleDist = fb.valid ? clamp(rawDist, lo, hi) : round1(rawDist);
    if (tray) {
      snaps.push(`与${tray.name}齐平`);
      if (fb.valid && Math.abs(axleDist - hi) <= 0.8) { axleDist = hi; snaps.push(id === 'front' ? '齐平托板前端' : '齐平托板后端'); }
      else if (fb.valid && Math.abs(axleDist - lo) <= 0.8) { axleDist = lo; snaps.push('贴近内侧限位'); }
      else { axleDist = fb.valid ? clamp(round1(axleDist), lo, hi) : round1(axleDist); }
    } else {
      axleDist = round1(axleDist);
    }
    const x = round2(frogX({ id, axleDist }, cfg));
    return { x, z, axleDist, snaps };
  }
  function diffConfigs(a, b) {
    const diffs = [];
    const n = v => Number(v).toFixed(2).replace(/\.?0+$/, '');
    const ne = (u, v, eps = 0.005) => Math.abs(u - v) > eps;
    if (ne(a.wheelDiameter, b.wheelDiameter)) diffs.push(`主轮 ${n(a.wheelDiameter)} → ${n(b.wheelDiameter)} mm`);
    if (ne(a.wheelbase, b.wheelbase)) diffs.push(`轴距 ${n(a.wheelbase)} → ${n(b.wheelbase)} mm`);
    if (ne(a.frameDrop, b.frameDrop)) diffs.push(`底盘高度 ${n(a.frameDrop)} → ${n(b.frameDrop)} mm`);
    for (const ma of a.mounts || []) {
      const mb = (b.mounts || []).find(m => m.id === ma.id);
      if (!mb) continue;
      const parts = [];
      if (ne(ma.lift, mb.lift)) parts.push(`抬高 ${n(ma.lift)}→${n(mb.lift)} mm`);
      if (ne(ma.length, mb.length)) parts.push(`长 ${n(ma.length)}→${n(mb.length)} mm`);
      if (parts.length) diffs.push(`${ma.name} ${parts.join(' · ')}`);
    }
    for (const fa of a.frogs || []) {
      const fb = (b.frogs || []).find(f => f.id === fa.id);
      if (!fb) continue;
      if (fa.enabled !== fb.enabled) { diffs.push(`${fa.name} ${fa.enabled ? '开' : '关'} → ${fb.enabled ? '开' : '关'}`); continue; }
      if (!fa.enabled) continue;
      const parts = [];
      if (ne(fa.axleDist, fb.axleDist)) parts.push(`距${fa.id === 'front' ? '前' : '后'}轴 ${n(fa.axleDist)}→${n(fb.axleDist)}`);
      if (ne(fa.diameter, fb.diameter)) parts.push(`Ø${n(fa.diameter)}→${n(fb.diameter)}`);
      if (parts.length) diffs.push(`${fa.name} ${parts.join(' · ')}`);
    }
    for (const ba of a.brakes || []) {
      const bb = (b.brakes || []).find(x => x.id === ba.id);
      if (!bb) continue;
      if (ba.enabled !== bb.enabled) {
        diffs.push(`${ba.name} ${ba.enabled ? `开(${n(ba.thickness)}mm)` : '关'} → ${bb.enabled ? `开(${n(bb.thickness)}mm)` : '关'}`);
        continue;
      }
      if (!ba.enabled) continue;
      const parts = [];
      if (ne(ba.thickness, bb.thickness)) parts.push(`厚${n(ba.thickness)}→${n(bb.thickness)}`);
      if (ne(ba.thin, bb.thin)) parts.push(`薄${n(ba.thin)}→${n(bb.thin)}`);
      if (ne(ba.length, bb.length)) parts.push(`长 ${n(ba.length)}→${n(bb.length)}`);
      const edA = Math.max(0, brakeEdgeDist(ba, a)), edB = Math.max(0, brakeEdgeDist(bb, b));
      if (ne(edA, edB)) parts.push(`${ba.id === 'front' ? '前沿距前托板最前边' : '后沿距尾托板最后边'} ${n(edA)}→${n(edB)} mm`);
      if (parts.length) diffs.push(`${ba.name} ${parts.join(' · ')}`);
    }
    return diffs;
  }
  function syncPositionAcrossTerrains(fromCfg, toCfg) {
    const spans = comparePlayRanges(fromCfg, toCfg);
    const rFrom = spans.A, rTo = spans.B;
    const spanTo = rTo.max - rTo.min || 1;
    const offset = clamp(fromCfg.position - rFrom.min, 0, spanTo);
    return rTo.min + offset;
  }
  function describeTerrain(cfg) {
    const obs = obstacleFor(cfg);
    if (obs.segments) {
      const segs = obs.segments.map(s => (s.deltaDeg > 0 ? '+' : '') + s.deltaDeg + '°').join(' / ');
      return segs ? `${obs.name} (${segs})` : obs.name;
    }
    if (obs.id !== 'curve') {
      const t = terrain(cfg);
      return `${obs.name} (R≈${Math.round(t.R)} mm · +${t.angleDeg.toFixed(1)}°)`;
    }
    if (!cfg.curvature || cfg.curvature <= 0) return '自由曲率 · 平地';
    return `自由曲率 R=${(1 / cfg.curvature).toFixed(1)} mm`;
  }
  function diffTerrains(a, b) {
    const idA = a.terrainId || 'curve', idB = b.terrainId || 'curve';
    if (idA !== idB || (idA === 'curve' && Math.abs((a.curvature || 0) - (b.curvature || 0)) > 1e-6)) {
      return [`${describeTerrain(a)} → ${describeTerrain(b)}`];
    }
    return [];
  }
  function linearEngage(e0, e1, dLim) {
    if (e0 <= dLim && e1 <= dLim) return Math.max(0, 1 - (e0 + e1) / (2 * dLim));
    if (e0 >= dLim && e1 >= dLim) return 0;
    const lo = Math.min(e0, e1), hi = Math.max(e0, e1), diff = hi - lo;
    if (diff < 1e-6) return Math.max(0, 1 - lo / dLim);
    const rem = dLim - lo;
    return (rem * rem) / (2 * dLim * diff);
  }
  function measureBrakeContact(cfg, range, samples = 40) {
    const L = Number.isFinite(cfg.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    const span = Math.max(0, (range.max - range.min) * L);
    const stepMm = samples > 1 ? span / (samples - 1) : span;
    const t = terrain(cfg);
    const geo = geometry(cfg);
    const brakePolys = geo.polygons.filter(p => p.type === 'brake');
    if (brakePolys.length === 0) {
      return {
        ratio: 0,
        dualRatio: 0,
        frontRatio: 0,
        rearRatio: 0,
        frontStrength: 0,
        rearStrength: 0,
        contactLength: 0,
        totalLength: span,
        minGap: Infinity,
        strength: 0,
        avgContactArea: 0,
        maxContactArea: 0,
        avgEntryAngleDeg: 0
      };
    }
    const supports = geo.supports.filter(s => !(s.id === 'frame-top' && s.z > 0));
    const tol = 0.002;
    let touch = 0, dual = 0, minGap = Infinity;
    const perBrake = { front: 0, rear: 0 };
    const perStrength = { front: 0, rear: 0 };
    let sumAreaTouch = 0, maxArea = 0, sumEntryDeg = 0, entrySamples = 0, totalStrengthRaw = 0;
    let prevTheta = null;

    for (let i = 0; i < samples; i++) {
      const pos = samples > 1 ? range.min + (range.max - range.min) * i / (samples - 1) : range.min;
      const xRef = pos * L;
      let pSol;
      if (prevTheta === null) {
        pSol = solvePoseFast(supports, xRef, t, -75 * D2R, 75 * D2R, 72, 24);
      } else {
        const loW = Math.max(-75 * D2R, prevTheta - 18 * D2R);
        const hiW = Math.min(75 * D2R, prevTheta + 18 * D2R);
        pSol = solvePoseFast(supports, xRef, t, loW, hiW, 14, 22);
        if (pSol.hitEdge && (loW > -74 * D2R || hiW < 74 * D2R)) {
          pSol = solvePoseFast(supports, xRef, t, -75 * D2R, 75 * D2R, 72, 24);
        }
      }
      prevTheta = pSol.theta;
      const c = Math.cos(pSol.theta), s = Math.sin(pSol.theta);
      let cnt = 0, frameArea = 0;

      for (let bi = 0; bi < brakePolys.length; bi++) {
        const bp = brakePolys[bi];
        const verts = bp.vertices;
        // Bottom edge is verts[3] (left/rear) -> verts[2] (right/front); check all 4 edges for exact min gap & contact
        let bestGap = Infinity, bestContact = null;
        for (let j = 0; j < 4; j++) {
          const va = verts[j], vb = verts[(j + 1) & 3];
          const steps = j === 2 ? 24 : 6;
          for (let q = 0; q <= steps; q++) {
            const lx = va.x + (vb.x - va.x) * (q / steps);
            const lz = va.z + (vb.z - va.z) * (q / steps);
            const nc = nearest(pSol.x + c * lx - s * lz, pSol.z + s * lx + c * lz, t);
            if (nc.distance < bestGap) {
              bestGap = nc.distance;
              bestContact = nc;
            }
          }
        }
        const gap = Math.max(0, bestGap);
        if (gap < minGap) minGap = gap;
        if (bestGap > tol) continue;
        cnt++;
        if (bp.side === 'front' || bp.side === 'rear') perBrake[bp.side]++;
        const v3 = verts[3], v2 = verts[2];
        const vLx = pSol.x + c * v3.x - s * v3.z, vLz = pSol.z + s * v3.x + c * v3.z;
        const vRx = pSol.x + c * v2.x - s * v2.z, vRz = pSol.z + s * v2.x + c * v2.z;
        const edgeLen = Math.hypot(vRx - vLx, vRz - vLz);
        const tL = bp.side === 'front' ? bp.thickness : bp.thin;
        const tR = bp.side === 'front' ? bp.thin : bp.thickness;
        const M = 12;
        let wSum = 0;
        for (let k = 0; k <= M; k++) {
          const u = k / M;
          const wx = vLx + (vRx - vLx) * u;
          const wz = vLz + (vRz - vLz) * u;
          const localT = tL + (tR - tL) * u;
          const dLim = Math.min(BRAKE_COMPRESSION, Math.max(0.1, localT));
          const d = Math.max(0, nearest(wx, wz, t).distance);
          const w = Math.max(0, 1 - d / dLim);
          wSum += (k === 0 || k === M ? 0.5 : 1) * w;
        }
        const area = BRAKE_WIDTH * edgeLen * (wSum / M);
        frameArea += area;
        const entryRad = Math.abs(Math.atan2(-bestContact.nx, bestContact.nz) - pSol.theta);
        const kAngle = 1 + 2.0 * Math.sin(Math.min(entryRad, 45 * D2R));
        const frameStr = area * kAngle * stepMm;
        totalStrengthRaw += frameStr;
        if (bp.side === 'front' || bp.side === 'rear') perStrength[bp.side] += frameStr / 1000;
        sumEntryDeg += entryRad * (180 / Math.PI);
        entrySamples++;
      }
      if (cnt > 0) {
        touch++;
        sumAreaTouch += frameArea;
        if (frameArea > maxArea) maxArea = frameArea;
      }
      if (cnt >= 2) dual++;
    }
    const ratio = touch / samples;
    return {
      ratio,
      dualRatio: dual / samples,
      frontRatio: perBrake.front / samples,
      rearRatio: perBrake.rear / samples,
      frontStrength: perStrength.front,
      rearStrength: perStrength.rear,
      contactLength: ratio * span,
      totalLength: span,
      minGap: Number.isFinite(minGap) ? minGap : Infinity,
      strength: totalStrengthRaw / 1000,
      avgContactArea: touch > 0 ? sumAreaTouch / touch : 0,
      maxContactArea: maxArea,
      avgEntryAngleDeg: entrySamples > 0 ? sumEntryDeg / entrySamples : 0
    };
  }
  function scoreBrakeMetrics(mA, mB, activeParts, opts = {}) {
    const strA = Number.isFinite(mA.strength) ? mA.strength : 0;
    const strB = Number.isFinite(mB.strength) ? mB.strength : 0;
    if (mA.ratio <= 0 || strA <= 0.05) {
      const rPen = mB.ratio > 0 ? 400 * mB.ratio + 4 * strB : 0;
      return -rPen - 1.0 * activeParts;
    }
    const normMm = Math.max(mA.totalLength, mB.totalLength, 200);
    const refStrength = Math.max(normMm * 0.55, 80);
    const strNormA = strA / refStrength;
    const strNormB = strB / refStrength;
    const leftNorm = mA.contactLength / normMm;
    const rightNorm = mB.contactLength / normMm;
    const strictZero = Boolean(opts.strictZeroRight);
    const leftReward = 220 * strNormA + 120 * leftNorm + 75 * mA.ratio + 15 * (mA.dualRatio || 0);
    const zeroRightBonus = mB.ratio === 0 ? (strictZero ? 140 : 60) + 14 * Math.min(0.8, mB.minGap) : 0;
    const rightPenalty = mB.ratio > 0
      ? (strictZero ? 2200 * strNormB + 850 * rightNorm + 220 * mB.ratio : 950 * strNormB + 360 * rightNorm + 125 * mB.ratio)
      : 0;
    return leftReward - rightPenalty + zeroRightBonus - 1.0 * activeParts;
  }
  function topoSignature(cfg) {
    const fm = (cfg.frogs[0].enabled ? 1 : 0) | (cfg.frogs[1].enabled ? 2 : 0) | (cfg.frogs[2].enabled ? 4 : 0);
    const bm = (cfg.brakes[0].enabled ? 1 : 0) | (cfg.brakes[1].enabled ? 2 : 0);
    return `${fm}-${bm}`;
  }
  function describeSetupStructured(cfg, mA, mB, flatMinGap, opts = {}) {
    const n = v => Number(v).toFixed(2).replace(/\.?0+$/, '');
    const pct = v => `${Math.round(v * 100)}%`;
    const rMain = (cfg.wheelDiameter || DEFAULTS.wheelDiameter) / 2;
    const mountedTrays = trays(cfg);
    const brakes = (cfg.brakes || []).map(b => {
      if (!b.enabled) {
        return { id: b.id, name: b.name, enabled: false, flatGapMm: null, summary: '不贴海绵（关闭）' };
      }
      const tray = mountedTrays.find(tr => tr.id === b.id);
      const flatGapMm = Math.round((rMain + (tray ? tray.bottom : 0) - b.thickness) * 100) / 100;
      const profileLabel = Math.abs(b.thickness - b.thin) < 1e-6
        ? `平贴 ${n(b.thickness)} mm`
        : `${b.id === 'front' ? '靠车头削薄' : '靠车尾削薄'}（厚 ${n(b.thickness)} → 薄 ${n(b.thin)} mm）`;
      const edgeDist = Math.max(0, Math.round(brakeEdgeDist(b, cfg) * 10) / 10);
      const positionLabel = b.id === 'front'
        ? (edgeDist < 0.05 ? '前沿齐平前托板最前边' : `前沿距前托板最前边 ${n(edgeDist)} mm`)
        : (edgeDist < 0.05 ? '后沿齐平尾托板最后边' : `后沿距尾托板最后边 ${n(edgeDist)} mm`);
      return {
        id: b.id,
        name: b.name,
        enabled: true,
        thickness: b.thickness,
        thin: b.thin,
        length: b.length,
        dx: b.dx,
        edgeDist,
        flatGapMm,
        profileLabel,
        positionLabel,
        summary: `${profileLabel} · 长 ${n(b.length)} mm · ${positionLabel} · 平地离地 ${n(flatGapMm)} mm`
      };
    });
    const frogs = (cfg.frogs || []).map(f => {
      const axleName = f.id === 'front' ? '前轴' : '后轴';
      if (!f.enabled) {
        return { id: f.id, name: f.name, enabled: false, axleName, summary: '不装导轮（关闭）' };
      }
      const spec = f.preset && f.preset !== 'custom' ? `${f.preset === '8' ? '830' : f.preset === '6' ? '620' : '520'} (Ø${n(f.diameter)} mm)` : `Ø${n(f.diameter)} mm`;
      return {
        id: f.id,
        name: f.name,
        enabled: true,
        diameter: f.diameter,
        preset: f.preset,
        axleName,
        axleDist: f.axleDist,
        summary: `${spec} · 距${axleName} ${n(f.axleDist)} mm`
      };
    });
    const activeBrakes = brakes.filter(b => b.enabled).map(b => b.name).join(' + ') || '不贴刹车海绵';
    const activeFrogs = frogs.filter(f => f.enabled).map(f => f.name).join(' + ') || '不装蛙腿导轮';
    const rText = mB.ratio === 0
      ? `放行坡 0% 零蹭（最小安全余量 ${Number.isFinite(mB.minGap) ? n(mB.minGap) + ' mm' : '无接触'}）`
      : `放行坡仅轻蹭 ${pct(mB.ratio)}（约 ${Math.round(mB.contactLength)} mm）`;
    const gapText = Number.isFinite(flatMinGap) ? `平地阶梯尺最低离地 ${n(flatMinGap)} mm` : '平地不蹭跑道';
    const reason = opts.infeasibleReason || `采用 ${activeBrakes} 配合 ${activeFrogs}：重刹坡擦刹约 ${Math.round(mA.contactLength)} mm（力度 ${n(mA.strength)}），${rText}，${gapText}。`;
    return { brakes, frogs, flatMinGap, reason };
  }
  function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  function solveNoBrakeTrajectory(cfgNoBrake, t, rng, samples) {
    const geo = geometry({ ...cfgNoBrake, terrainId: t.id });
    const supports = geo.supports.filter(s => !(s.id === 'frame-top' && s.z > 0));
    const nSup = supports.length;
    const L = cfgNoBrake.wheelbase;
    const isPoly = t.kind === 'polyline';
    const hardMin = isPoly ? -12 * D2R : -6 * D2R;
    const hardMax = isPoly ? 26 * D2R : 62 * D2R;
    const gr = 0.6180339887498949;
    let prevTheta = null;
    const poses = new Array(samples);
    for (let i = 0; i < samples; i++) {
      const pos = samples > 1 ? rng.min + (rng.max - rng.min) * i / (samples - 1) : rng.min;
      const xRef = pos * L;
      let minA = prevTheta === null ? hardMin : Math.max(hardMin, prevTheta - 16 * D2R);
      let maxA = prevTheta === null ? hardMax : Math.min(hardMax, prevTheta + 16 * D2R);
      let count = prevTheta === null ? 20 : 10;
      let step = (maxA - minA) / count;
      let best = 0, bestH = Infinity;
      const scanWindow = () => {
        best = 0; bestH = Infinity;
        for (let k = 0; k <= count; k++) {
          const a = minA + k * step, c = Math.cos(a), s = Math.sin(a);
          let h = -Infinity;
          for (let j = 0; j < nSup; j++) {
            const p = supports[j];
            const v = offsetHeight(xRef + c * p.x - s * p.z, p.r, t) - (s * p.x + c * p.z);
            if (v > h) h = v;
          }
          if (h < bestH) { best = k; bestH = h; }
        }
      };
      scanWindow();
      if ((best === 0 && minA > hardMin + 1e-4) || (best === count && maxA < hardMax - 1e-4)) {
        minA = hardMin; maxA = hardMax; count = 20; step = (maxA - minA) / count;
        scanWindow();
      }
      let lo = minA + Math.max(0, best - 2) * step, hi = minA + Math.min(count, best + 2) * step;
      let a = hi - gr * (hi - lo), b = lo + gr * (hi - lo);
      let ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      let ha = -Infinity, hb = -Infinity;
      for (let j = 0; j < nSup; j++) {
        const p = supports[j];
        const va = offsetHeight(xRef + ca * p.x - sa * p.z, p.r, t) - (sa * p.x + ca * p.z);
        const vb = offsetHeight(xRef + cb * p.x - sb * p.z, p.r, t) - (sb * p.x + cb * p.z);
        if (va > ha) ha = va;
        if (vb > hb) hb = vb;
      }
      for (let k = 0; k < 18; k++) {
        if (ha < hb) {
          hi = b; b = a; hb = ha;
          a = hi - gr * (hi - lo); ca = Math.cos(a); sa = Math.sin(a); ha = -Infinity;
          for (let j = 0; j < nSup; j++) {
            const p = supports[j];
            const va = offsetHeight(xRef + ca * p.x - sa * p.z, p.r, t) - (sa * p.x + ca * p.z);
            if (va > ha) ha = va;
          }
        } else {
          lo = a; a = b; ha = hb;
          b = lo + gr * (hi - lo); cb = Math.cos(b); sb = Math.sin(b); hb = -Infinity;
          for (let j = 0; j < nSup; j++) {
            const p = supports[j];
            const vb = offsetHeight(xRef + cb * p.x - sb * p.z, p.r, t) - (sb * p.x + cb * p.z);
            if (vb > hb) hb = vb;
          }
        }
      }
      const theta = (lo + hi) / 2;
      prevTheta = theta;
      const c = Math.cos(theta), s = Math.sin(theta);
      let zPose = -Infinity;
      for (let j = 0; j < nSup; j++) {
        const p = supports[j];
        const v = offsetHeight(xRef + c * p.x - s * p.z, p.r, t) - (s * p.x + c * p.z);
        if (v > zPose) zPose = v;
      }
      poses[i] = { x: xRef, z: zPose, c, s, theta };
    }
    return poses;
  }
  function buildBrakeCatalog(side, base) {
    const rMain = base.wheelDiameter / 2;
    const bb = brakeBounds(side, base);
    if (bb.span < 1) return { xs: [], depths: [], items: [], trayBottom: bb.tray ? bb.tray.bottom : 0 };
    const trayBottom = bb.tray.bottom;
    const maxThick = Math.min(3, Math.floor(trayBottom + rMain - 0.1));
    if (maxThick < 1) return { xs: [], depths: [], items: [], trayBottom };
    const minPracticalLen = Math.min(6, Math.max(1, Math.floor(bb.span * 2) / 2));
    const nX = Math.max(2, Math.min(20, Math.round(bb.span / 1.2) + 1));
    const xs = [];
    for (let i = 0; i < nX; i++) {
      const x = i === 0 ? bb.minX : i === nX - 1 ? bb.maxX : Math.round((bb.minX + (bb.maxX - bb.minX) * i / (nX - 1)) * 10) / 10;
      if (!xs.length || x > xs[xs.length - 1] + 0.05) xs.push(x);
    }
    const depths = [0.3, 1, 2, 3].filter(d => d <= maxThick + 1e-6);
    const dIdxOf = v => depths.indexOf(v);
    const round1 = v => Math.round(v * 10) / 10;
    const items = [];
    const seen = new Set();
    for (let iL = 0; iL < xs.length; iL++) {
      for (let iR = iL + 1; iR < xs.length; iR++) {
        const len = Math.round((xs[iR] - xs[iL]) * 2) / 2;
        if (len < minPracticalLen || len > bb.span + 1e-6) continue;
        const bx = brakeDxBounds(side, len, base);
        if (!bx.valid) continue;
        const dxMin = Math.ceil(bx.min * 10 - 1e-6) / 10;
        const dxMax = Math.floor(bx.max * 10 + 1e-6) / 10;
        if (dxMin > dxMax + 1e-6) continue;
        const dx = round1(clamp((xs[iL] + xs[iR]) / 2 - bb.trayCenter, dxMin, dxMax));
        for (const th of [1, 2, 3]) {
          if (th > maxThick) continue;
          for (const tn of depths) {
            if (tn > th + 1e-6) continue;
            const k = `${len}|${dx}|${th}|${tn}`;
            if (seen.has(k)) continue;
            seen.add(k);
            const dL = side === 'front' ? dIdxOf(th) : dIdxOf(tn);
            const dR = side === 'front' ? dIdxOf(tn) : dIdxOf(th);
            const edgeLen = Math.hypot(len, th - tn);
            const avgDLim = Math.min(BRAKE_COMPRESSION, Math.max(0.1, (th + tn) * 0.5));
            const pref = Math.min(len, 14) * 0.015 - Math.abs(dx) * 0.002;
            items.push({ len, dx, th, tn, iL, iR, dL, dR, edgeLen, avgDLim, pref });
          }
        }
      }
    }
    return { xs, depths, items, trayBottom };
  }
  function evalTrayGrid(cat, posesL, tL, posesR, tR) {
    const nX = cat.xs.length, nD = cat.depths.length, N = posesL.length;
    const maskL = new Uint32Array(nX * nD);
    const maskR = new Uint32Array(nX * nD);
    const gapR = new Float32Array(nX * nD);
    const gapLMat = new Float32Array(nX * nD * N);
    const gapRMat = new Float32Array(nX * nD * N);
    const angLMat = new Float32Array(nX * N);
    const angRMat = new Float32Array(nX * N);
    const tol = 0.005;
    for (let xi = 0; xi < nX; xi++) {
      const lx = cat.xs[xi];
      for (let di = 0; di < nD; di++) {
        const lz = cat.trayBottom - cat.depths[di];
        const idx = xi * nD + di;
        const rowOff = idx * N;
        let mL = 0, mR = 0, minGR = Infinity;
        for (let i = 0; i < N; i++) {
          const pL = posesL[i];
          const nL = nearest(pL.x + pL.c * lx - pL.s * lz, pL.z + pL.s * lx + pL.c * lz, tL);
          const dL = nL.distance;
          gapLMat[rowOff + i] = dL;
          if (dL <= tol) mL |= (1 << i);
          const pR = posesR[i];
          const nR = nearest(pR.x + pR.c * lx - pR.s * lz, pR.z + pR.s * lx + pR.c * lz, tR);
          const dR = nR.distance;
          gapRMat[rowOff + i] = dR;
          if (dR <= tol) mR |= (1 << i);
          if (dR < minGR) minGR = dR;
          if (di === 0) {
            const eL = Math.abs(Math.atan2(-nL.nx, nL.nz) - pL.theta);
            angLMat[xi * N + i] = 1 + 2.0 * Math.sin(Math.min(eL, 45 * D2R));
            const eR = Math.abs(Math.atan2(-nR.nx, nR.nz) - pR.theta);
            angRMat[xi * N + i] = 1 + 2.0 * Math.sin(Math.min(eR, 45 * D2R));
          }
        }
        maskL[idx] = mL >>> 0;
        maskR[idx] = mR >>> 0;
        gapR[idx] = minGR;
      }
    }
    return { maskL, maskR, gapR, gapLMat, gapRMat, angLMat, angRMat, nD, N };
  }
  function optimizeBrakesForFrog(cfgNoBrake, catF, catR, tL, rL, tR, rR, N = 26) {
    const posesL = solveNoBrakeTrajectory(cfgNoBrake, tL, rL, N);
    const posesR = solveNoBrakeTrajectory(cfgNoBrake, tR, rR, N);
    const spanL = Math.max(1, (rL.max - rL.min) * cfgNoBrake.wheelbase);
    const spanR = Math.max(1, (rR.max - rR.min) * cfgNoBrake.wheelbase);
    const stepMmL = N > 1 ? spanL / (N - 1) : spanL;
    const stepMmR = N > 1 ? spanR / (N - 1) : spanR;
    const gF = evalTrayGrid(catF, posesL, tL, posesR, tR);
    const gR = evalTrayGrid(catR, posesL, tL, posesR, tR);
    const frogParts = cfgNoBrake.frogs.filter(f => f.enabled).length;
    let maxLeftCount = 0;

    function calcFastStrength(g, it, mask, isLeft, stepMm) {
      if (!mask) return 0;
      const gapMat = isLeft ? g.gapLMat : g.gapRMat;
      const angMat = isLeft ? g.angLMat : g.angRMat;
      const offL = (it.iL * g.nD + it.dL) * g.N;
      const offR = (it.iR * g.nD + it.dR) * g.N;
      const aOffL = it.iL * g.N;
      const aOffR = it.iR * g.N;
      let sum = 0;
      for (let bits = mask; bits; bits &= bits - 1) {
        const i = 31 - Math.clz32(bits & -bits);
        const g0 = gapMat[offL + i];
        const g1 = gapMat[offR + i];
        const gMin = Math.min(g0, g1, 0);
        const eng = linearEngage(Math.max(0, g0 - gMin), Math.max(0, g1 - gMin), it.avgDLim);
        if (eng <= 0) continue;
        const kAng = g0 <= g1 ? angMat[aOffL + i] : angMat[aOffR + i];
        sum += it.edgeLen * BRAKE_WIDTH * eng * kAng;
      }
      return (sum * stepMm) / 1000;
    }

    function scoreSide(cat, g) {
      const buckets = new Map();
      let bestNorm = null, bestZero = null;
      const nD = g.nD;
      for (let idx = 0; idx < cat.items.length; idx++) {
        const it = cat.items[idx];
        const kL = it.iL * nD + it.dL;
        const kR = it.iR * nD + it.dR;
        const mL = (g.maskL[kL] | g.maskL[kR]) >>> 0;
        const cntL = popcount32(mL);
        if (cntL > maxLeftCount) maxLeftCount = cntL;
        if (cntL === 0) continue;
        const mR = (g.maskR[kL] | g.maskR[kR]) >>> 0;
        const cntR = popcount32(mR);
        const minGR = Math.min(g.gapR[kL], g.gapR[kR]);
        const strL = calcFastStrength(g, it, mL, true, stepMmL);
        const strR = calcFastStrength(g, it, mR, false, stepMmR);
        const metL = { ratio: cntL / N, dualRatio: 0, contactLength: (cntL / N) * spanL, totalLength: spanL, strength: strL };
        const metR = { ratio: cntR / N, contactLength: (cntR / N) * spanR, totalLength: spanR, minGap: minGR, strength: strR };
        const sc = scoreBrakeMetrics(metL, metR, frogParts + 1, {}) + it.pref;
        const scZ = scoreBrakeMetrics(metL, metR, frogParts + 1, { strictZeroRight: true }) + it.pref;
        const entry = { it, mL, mR, cntL, cntR, minGR, strL, strR, sc, scZ };
        if (!bestNorm || sc > bestNorm.sc) bestNorm = entry;
        if (cntR === 0 && (!bestZero || scZ > bestZero.scZ)) bestZero = entry;
        const bKey = cntR <= 4 ? cntR : 5;
        const arr = buckets.get(bKey) || [];
        if (arr.length < 4 || sc > arr[arr.length - 1].sc) {
          arr.push(entry);
          arr.sort((a, b) => b.sc - a.sc);
          if (arr.length > 4) arr.pop();
          buckets.set(bKey, arr);
        }
      }
      const pool = [];
      for (const arr of buckets.values()) for (const e of arr) pool.push(e);
      if (bestZero && !pool.includes(bestZero)) pool.push(bestZero);
      return { bestNorm, bestZero, pool };
    }

    const resF = scoreSide(catF, gF);
    const resR = scoreSide(catR, gR);
    let bestDualNorm = null, bestDualZero = null;
    for (const f of resF.pool) {
      for (const r of resR.pool) {
        const mL = (f.mL | r.mL) >>> 0;
        const dualL = (f.mL & r.mL) >>> 0;
        const mR = (f.mR | r.mR) >>> 0;
        const cntL = popcount32(mL);
        const cntDual = popcount32(dualL);
        const cntR = popcount32(mR);
        const minGR = Math.min(f.minGR, r.minGR);
        const metL = { ratio: cntL / N, dualRatio: cntDual / N, contactLength: (cntL / N) * spanL, totalLength: spanL, strength: f.strL + r.strL };
        const metR = { ratio: cntR / N, contactLength: (cntR / N) * spanR, totalLength: spanR, minGap: minGR, strength: f.strR + r.strR };
        const pref = f.it.pref + r.it.pref;
        const sc = scoreBrakeMetrics(metL, metR, frogParts + 2, {}) + pref;
        const scZ = scoreBrakeMetrics(metL, metR, frogParts + 2, { strictZeroRight: true }) + pref;
        if (!bestDualNorm || sc > bestDualNorm.sc) bestDualNorm = { f, r, sc, scZ, cntR };
        if (cntR === 0 && (!bestDualZero || scZ > bestDualZero.scZ)) bestDualZero = { f, r, sc, scZ, cntR };
      }
    }

    const candidates = [];
    const pushCand = (fE, rE, sc, scZ, cntR) => {
      const c = clone(cfgNoBrake);
      c.brakes[0] = fE ? { ...c.brakes[0], enabled: true, thickness: fE.it.th, thin: fE.it.tn, length: fE.it.len, dx: fE.it.dx } : { ...c.brakes[0], enabled: false };
      c.brakes[1] = rE ? { ...c.brakes[1], enabled: true, thickness: rE.it.th, thin: rE.it.tn, length: rE.it.len, dx: rE.it.dx } : { ...c.brakes[1], enabled: false };
      candidates.push({ cfg: c, topo: topoSignature(c), sc, scZ, zeroRight: cntR === 0 });
    };
    if (resF.bestNorm) pushCand(resF.bestNorm, null, resF.bestNorm.sc, resF.bestNorm.scZ, resF.bestNorm.cntR);
    if (resF.bestZero && resF.bestZero !== resF.bestNorm) pushCand(resF.bestZero, null, resF.bestZero.sc, resF.bestZero.scZ, 0);
    if (resR.bestNorm) pushCand(null, resR.bestNorm, resR.bestNorm.sc, resR.bestNorm.scZ, resR.bestNorm.cntR);
    if (resR.bestZero && resR.bestZero !== resR.bestNorm) pushCand(null, resR.bestZero, resR.bestZero.sc, resR.bestZero.scZ, 0);
    if (bestDualNorm) pushCand(bestDualNorm.f, bestDualNorm.r, bestDualNorm.sc, bestDualNorm.scZ, bestDualNorm.cntR);
    if (bestDualZero && bestDualZero !== bestDualNorm) pushCand(bestDualZero.f, bestDualZero.r, bestDualZero.sc, bestDualZero.scZ, 0);

    return {
      candidates,
      evaluatedCount: catF.items.length + catR.items.length + resF.pool.length * resR.pool.length,
      maxLeftCount
    };
  }
  function buildSuggestStepper(cfgLeft, cfgRight) {
    const base = clone(cfgLeft);
    const tA = terrain(cfgLeft), tB = terrain(cfgRight);
    const identicalTerrains = diffTerrains(cfgLeft, cfgRight).length === 0;
    const rA = playRange(cfgLeft), rB = playRange(cfgRight);
    const round1 = v => Math.round(v * 10) / 10;
    const before = {
      left: measureBrakeContact(cfgLeft, rA, 48),
      right: measureBrakeContact(cfgRight, rB, 48)
    };
    const catF = buildBrakeCatalog('front', base);
    const catR = buildBrakeCatalog('rear', base);
    const rMain = base.wheelDiameter / 2;
    const mountedTrays = trays(base);
    const fTray = mountedTrays[0], rTray = mountedTrays[1];
    const frogClearsFlat = (id, d) => {
      const tr = id === 'front' ? fTray : rTray;
      return d / 2 - tr.z <= rMain - 0.05;
    };

    // Stage 1: Build diverse frog configurations across ALL 8 frog masks, and globally solve brakes via No-Brake Pose Decomposition
    const frogConfigs = [];
    const seenFrog = new Set();
    const topologiesAttempted = new Set();
    const recordTopos = fm => {
      if (catF.items.length) topologiesAttempted.add(`${fm}-1`);
      if (catR.items.length) topologiesAttempted.add(`${fm}-2`);
      if (catF.items.length && catR.items.length) topologiesAttempted.add(`${fm}-3`);
    };
    const pushFrog = (cfg, fm) => {
      if (cfg.frogs.some(f => f.enabled && !frogClearsFlat(f.id, f.diameter))) return;
      if (validate(cfg).length) return;
      recordTopos(fm);
      const fk = cfg.frogs.map(f => f.enabled ? `${f.diameter}@${f.axleDist}` : '-').join('|');
      if (seenFrog.has(fk)) return;
      seenFrog.add(fk);
      frogConfigs.push({ cfg, fm });
    };
    const mkEmpty = () => {
      const c = clone(base);
      c.frogs.forEach(f => { f.enabled = false; });
      c.brakes.forEach(b => { b.enabled = false; });
      return c;
    };
    pushFrog(mkEmpty(), 0);

    const sampleFrogPos = (id, d, n) => {
      const fb = frogAxleDistBounds(id, d, base);
      if (!fb.valid) return [];
      const lo = Math.ceil(fb.min * 10 - 1e-6) / 10;
      const hi = Math.floor(fb.max * 10 + 1e-6) / 10;
      if (lo > hi + 1e-6) return [];
      const out = [];
      for (let i = 0; i < n; i++) {
        const v = round1(lo + (hi - lo) * i / Math.max(1, n - 1));
        if (!out.length || Math.abs(v - out[out.length - 1]) > 0.2) out.push(v);
      }
      return out;
    };

    for (const [idx, id, fm] of [[0, 'front', 1], [1, 'waist', 2], [2, 'rear', 4]]) {
      for (const d of [5, 6, 8]) {
        if (!frogClearsFlat(id, d)) continue;
        for (const ad of sampleFrogPos(id, d, 5)) {
          const c = mkEmpty();
          c.frogs[idx] = { ...c.frogs[idx], enabled: true, diameter: d, preset: String(d), axleDist: ad };
          pushFrog(c, fm);
        }
      }
    }
    const multiDiams = [8, 6].filter(d => frogClearsFlat('front', d) && frogClearsFlat('rear', d));
    if (!multiDiams.length && frogClearsFlat('front', 5) && frogClearsFlat('rear', 5)) multiDiams.push(5);
    for (const d of multiDiams) {
      const pF = sampleFrogPos('front', d, 2);
      const pW = sampleFrogPos('waist', d, 2);
      const pR = sampleFrogPos('rear', d, 2);
      for (const a of pF) for (const b of pW) {
        const c = mkEmpty();
        c.frogs[0] = { ...c.frogs[0], enabled: true, diameter: d, preset: String(d), axleDist: a };
        c.frogs[1] = { ...c.frogs[1], enabled: true, diameter: d, preset: String(d), axleDist: b };
        pushFrog(c, 3);
      }
      for (const a of pF) for (const b of pR) {
        const c = mkEmpty();
        c.frogs[0] = { ...c.frogs[0], enabled: true, diameter: d, preset: String(d), axleDist: a };
        c.frogs[2] = { ...c.frogs[2], enabled: true, diameter: d, preset: String(d), axleDist: b };
        pushFrog(c, 5);
      }
      for (const a of pW) for (const b of pR) {
        if (Math.abs(b - a) < d) continue;
        const c = mkEmpty();
        c.frogs[1] = { ...c.frogs[1], enabled: true, diameter: d, preset: String(d), axleDist: a };
        c.frogs[2] = { ...c.frogs[2], enabled: true, diameter: d, preset: String(d), axleDist: b };
        pushFrog(c, 6);
      }
      if (pF.length && pW.length && pR.length && Math.abs(pR[pR.length - 1] - pW[0]) >= d) {
        const c = mkEmpty();
        c.frogs[0] = { ...c.frogs[0], enabled: true, diameter: d, preset: String(d), axleDist: pF[0] };
        c.frogs[1] = { ...c.frogs[1], enabled: true, diameter: d, preset: String(d), axleDist: pW[0] };
        c.frogs[2] = { ...c.frogs[2], enabled: true, diameter: d, preset: String(d), axleDist: pR[pR.length - 1] };
        pushFrog(c, 7);
      }
    }

    let candidatesEvaluated = 0;
    let maxLeftPossible = false;
    const allCands = [];
    const evalFrogPool = cfg => {
      const opt = optimizeBrakesForFrog(cfg, catF, catR, tA, rA, tB, rB, 22);
      candidatesEvaluated += opt.evaluatedCount;
      if (opt.maxLeftCount > 0) maxLeftPossible = true;
      for (const item of opt.candidates) allCands.push(item);
      return opt.candidates;
    };

    const exactCache = new Map();
    const evalExact48 = c => {
      const key = JSON.stringify([c.frogs, c.brakes]);
      if (exactCache.has(key)) return exactCache.get(key);
      if (validate(c).length) { exactCache.set(key, null); return null; }
      const flat = solve({ ...c, terrainId: 'curve', curvature: 0, position: 0 });
      if (flat.mainGrounded < 2) { exactCache.set(key, null); return null; }
      const flatBrakes = flat.polygons.filter(p => p.type === 'brake');
      const flatMinGap = flatBrakes.length ? Math.min(...flatBrakes.map(p => p.gap)) : Infinity;
      if (flatBrakes.length && flatMinGap < 0.1) { exactCache.set(key, null); return null; }

      const cfgA = { ...c, terrainId: cfgLeft.terrainId, curvature: cfgLeft.curvature };
      const cfgB = { ...c, terrainId: cfgRight.terrainId, curvature: cfgRight.curvature };
      const mA = measureBrakeContact(cfgA, playRange(cfgA), 48);
      const mB = measureBrakeContact(cfgB, playRange(cfgB), 48);
      const active = c.frogs.filter(f => f.enabled).length + c.brakes.filter(b => b.enabled).length;
      const exactScore = scoreBrakeMetrics(mA, mB, active);
      const res = {
        cfg: clone(c),
        topo: topoSignature(c),
        metrics: { left: mA, right: mB },
        flatMinGap,
        score: exactScore
      };
      exactCache.set(key, res);
      return res;
    };

    const pruneExact48 = entry => {
      let best = entry;
      let changed = true;
      while (changed && best) {
        changed = false;
        const nBrakes = best.cfg.brakes.filter(b => b.enabled).length;
        if (nBrakes >= 2) {
          for (let i = 0; i < 2; i++) {
            if (!best.cfg.brakes[i].enabled) continue;
            const isDead = (i === 0 && best.metrics.left.frontRatio === 0) || (i === 1 && best.metrics.left.rearRatio === 0);
            const cand = clone(best.cfg);
            cand.brakes[i].enabled = false;
            const ev = evalExact48(cand);
            if (!ev) continue;
            if (isDead || (ev.score >= best.score - 0.05 && ev.metrics.left.strength >= best.metrics.left.strength * 0.98 && ev.metrics.right.ratio <= best.metrics.right.ratio + 1e-6 && ev.metrics.right.strength <= best.metrics.right.strength + 0.1)) {
              best = ev;
              changed = true;
              break;
            }
          }
          if (changed) continue;
        }
        for (let i = 0; i < 3; i++) {
          if (!best.cfg.frogs[i].enabled) continue;
          const cand = clone(best.cfg);
          cand.frogs[i].enabled = false;
          const ev = evalExact48(cand);
          if (ev && ev.score >= best.score - 0.05 && ev.metrics.left.strength >= best.metrics.left.strength * 0.98 && ev.metrics.right.ratio <= best.metrics.right.ratio + 1e-6 && ev.metrics.right.strength <= best.metrics.right.strength + 0.1) {
            best = ev;
            changed = true;
            break;
          }
        }
      }
      return best;
    };

    const tasks = [];
    const verified = [];
    const rawPicked = [];
    const prunedPool = [];
    const seenPruned = new Set();
    const isFeasible = v => v && v.metrics.left.ratio > 0 && v.metrics.left.strength > v.metrics.right.strength + 1e-6 && v.metrics.left.ratio > v.metrics.right.ratio + 1e-9 && v.score > 0;
    const outcomeKey = v => `${v.topo}|${Math.round(v.metrics.left.contactLength)}|${Math.round(v.metrics.right.contactLength)}`;

    if (!identicalTerrains && (catF.items.length || catR.items.length)) {
      for (const fc of frogConfigs) {
        tasks.push(() => { evalFrogPool(fc.cfg); });
      }
      tasks.push(() => {
        allCands.sort((a, b) => b.sc - a.sc);
        const frogSeeds = [];
        const seenSeedFk = new Set();
        const addFrogSeed = item => {
          if (!item || !item.cfg.frogs.some(f => f.enabled)) return;
          const fk = item.cfg.frogs.map(f => f.enabled ? `${f.diameter}@${f.axleDist}` : '-').join('|');
          if (!seenSeedFk.has(fk)) { seenSeedFk.add(fk); frogSeeds.push(item.cfg); }
        };
        for (const item of allCands) {
          if (frogSeeds.length >= 3) break;
          addFrogSeed(item);
        }
        addFrogSeed([...allCands].filter(x => x.zeroRight).sort((a, b) => b.scZ - a.scZ)[0]);

        const stage2Jobs = [];
        for (const seed of frogSeeds) {
          for (let i = 0; i < 3; i++) {
            if (!seed.frogs[i].enabled) continue;
            const fb = frogAxleDistBounds(seed.frogs[i].id, seed.frogs[i].diameter, seed);
            if (!fb.valid) continue;
            const lo = Math.ceil(fb.min * 10 - 1e-6) / 10;
            const hi = Math.floor(fb.max * 10 + 1e-6) / 10;
            for (const dAd of [-1.5, -0.7, 0.7, 1.5]) {
              const candAd = round1(clamp(seed.frogs[i].axleDist + dAd, lo, hi));
              const next = clone(seed);
              next.frogs[i].axleDist = candAd;
              next.brakes.forEach(b => { b.enabled = false; });
              if (next.frogs.some(f => f.enabled && !frogClearsFlat(f.id, f.diameter))) continue;
              if (validate(next).length) continue;
              const fk = next.frogs.map(f => f.enabled ? `${f.diameter}@${f.axleDist}` : '-').join('|');
              if (seenFrog.has(fk)) continue;
              seenFrog.add(fk);
              stage2Jobs.push(() => { evalFrogPool(next); });
            }
          }
        }
        stage2Jobs.push(() => {
          allCands.sort((a, b) => b.sc - a.sc);
          const shortlist = [];
          const seenTopoShort = new Set();
          const seenCfgShort = new Set();
          const pushShort = c => {
            const k = JSON.stringify([c.frogs, c.brakes]);
            if (seenCfgShort.has(k)) return false;
            seenCfgShort.add(k);
            shortlist.push(c);
            return true;
          };
          const bestZeroCand = [...allCands].filter(x => x.zeroRight).sort((a, b) => b.scZ - a.scZ)[0];
          if (bestZeroCand) pushShort(bestZeroCand.cfg);
          for (const item of allCands) {
            if (shortlist.length >= 10) break;
            if (!seenTopoShort.has(item.topo)) {
              seenTopoShort.add(item.topo);
              pushShort(item.cfg);
            }
          }
          for (const item of allCands) {
            if (shortlist.length >= 10) break;
            pushShort(item.cfg);
          }
          const stage3Jobs = shortlist.map(candCfg => () => {
            const raw = evalExact48(candCfg);
            if (raw) verified.push(raw);
          });
          stage3Jobs.push(() => {
            verified.sort((a, b) => b.score - a.score);
            const feasibleRaw = identicalTerrains ? [] : verified.filter(isFeasible);
            if (feasibleRaw.length > 0) {
              const usedToposRaw = new Set();
              const usedOutcomesRaw = new Set();
              for (const v of feasibleRaw) {
                if (rawPicked.length >= 4) break;
                if (!usedToposRaw.has(v.topo) && !usedOutcomesRaw.has(outcomeKey(v))) {
                  rawPicked.push(v);
                  usedToposRaw.add(v.topo);
                  usedOutcomesRaw.add(outcomeKey(v));
                }
              }
              const bestZeroRaw = feasibleRaw.find(v => v.metrics.right.ratio === 0 && v.metrics.left.ratio > 0);
              if (bestZeroRaw && !rawPicked.includes(bestZeroRaw)) rawPicked.push(bestZeroRaw);
              for (const v of feasibleRaw) {
                if (rawPicked.length >= 6) break;
                if (!rawPicked.includes(v)) rawPicked.push(v);
              }
              const pruneJobs = rawPicked.map(r => () => {
                const p = pruneExact48(r);
                if (!isFeasible(p)) return;
                const pk = JSON.stringify([p.cfg.frogs, p.cfg.brakes]);
                if (seenPruned.has(pk)) return;
                seenPruned.add(pk);
                prunedPool.push(p);
              });
              tasks.push(...pruneJobs);
            }
          });
          tasks.push(...stage3Jobs);
        });
        tasks.push(...stage2Jobs);
      });
    }

    const finalize = () => {
      if (prunedPool.length > 0) {
        prunedPool.sort((a, b) => b.score - a.score);
        const picked = [];
        const usedTopos = new Set();
        const usedOutcomes = new Set();
        for (const v of prunedPool) {
          if (picked.length >= 3) break;
          if (!usedTopos.has(v.topo) && !usedOutcomes.has(outcomeKey(v))) {
            picked.push(v);
            usedTopos.add(v.topo);
            usedOutcomes.add(outcomeKey(v));
          }
        }
        const bestZeroRight = prunedPool.find(v => v.metrics.right.ratio === 0 && v.metrics.left.ratio > 0);
        if (bestZeroRight && !picked.includes(bestZeroRight) && picked.length >= 2) {
          picked[2] = bestZeroRight;
        }
        for (const v of prunedPool) {
          if (picked.length >= 3) break;
          if (!picked.includes(v)) picked.push(v);
        }
        picked.sort((a, b) => b.score - a.score);

        if (picked.length > 0) {
          const top3 = picked.map((v, idx) => {
            let tag = idx === 0 ? '综合最优' : '备选方案';
            if (idx > 0) {
              if (v.metrics.right.ratio === 0 && picked[0].metrics.right.ratio > 0) tag = '右侧零蹭';
              else if (v.metrics.left.ratio > picked[0].metrics.left.ratio + 0.03) tag = '强刹备选';
              else if (v.cfg.frogs.filter(f => f.enabled).length === 0) tag = '极简无蛙腿';
              else tag = `备选 #${idx + 1}`;
            }
            return {
              rank: idx + 1,
              tag,
              cfg: v.cfg,
              topo: v.topo,
              score: v.score,
              metrics: v.metrics,
              flatMinGap: v.flatMinGap,
              changes: diffConfigs(cfgLeft, v.cfg),
              structured: describeSetupStructured(v.cfg, v.metrics.left, v.metrics.right, v.flatMinGap)
            };
          });

          const top1 = top3[0];
          const after = top1.metrics;
          const n1 = v => Number(v).toFixed(1).replace(/\.?0+$/, '');
          const pct = v => `${Math.round(v * 100)}%`;
          const summary = `重刹坡力度 ${n1(before.left.strength)} → ${n1(after.left.strength)}（擦刹 ${pct(after.left.ratio)}），放行坡力度 ${n1(before.right.strength)} → ${n1(after.right.strength)}（接触 ${pct(after.right.ratio)}）。`;
          return {
            feasible: true,
            infeasibleReason: '',
            cfg: top1.cfg,
            before,
            after,
            changes: top1.changes,
            top3,
            searchStats: { topologiesEvaluated: topologiesAttempted.size, candidatesEvaluated, verifiedCount: verified.length },
            identicalTerrains: false,
            summary
          };
        }
      }

      // Honest Infeasibility Gate: return clean zero-frog zero-brake baseline
      const cleanCfg = mkEmpty();
      let infeasibleReason = '';
      if (identicalTerrains) {
        infeasibleReason = '当前两个对比坡道完全一样，无法做到“一个重刹、一个不蹭”；请把其中一个换成不同坡度或弧度。';
      } else if (tA.kind === 'curve' && !Number.isFinite(tA.R)) {
        infeasibleReason = '目标重刹坡设成了平地，平地上合法刹车海绵不会擦地；请对调两个坡道，或给重刹坡选择坡度。';
      } else if (!maxLeftPossible) {
        infeasibleReason = '当前托板位置偏高，即使贴最厚 3mm 海绵在重刹坡也够不到跑道；建议先把托板垫低（减小抬高值）再重算。';
      } else {
        infeasibleReason = '当前放行坡比重刹坡更陡，只要在重刹坡能蹭到的海绵，在放行坡一定会蹭得更凶；建议暂不贴海绵（不贴白不贴），或对调两个坡道、降低托板高度。';
      }
      const zeroMetric = rng => ({
        ratio: 0,
        dualRatio: 0,
        frontRatio: 0,
        rearRatio: 0,
        frontStrength: 0,
        rearStrength: 0,
        contactLength: 0,
        totalLength: Math.max(0, (rng.max - rng.min) * (base.wheelbase || DEFAULTS.wheelbase)),
        minGap: Infinity,
        strength: 0,
        avgContactArea: 0,
        maxContactArea: 0,
        avgEntryAngleDeg: 0
      });
      const mZeroA = zeroMetric(rA), mZeroB = zeroMetric(rB);
      const cleanPlan = {
        rank: 1,
        tag: '无正向解 · 保持极简',
        cfg: cleanCfg,
        topo: '0-0',
        score: 0,
        metrics: { left: mZeroA, right: mZeroB },
        flatMinGap: Infinity,
        changes: diffConfigs(cfgLeft, cleanCfg),
        structured: describeSetupStructured(cleanCfg, mZeroA, mZeroB, Infinity, { infeasibleReason })
      };
      return {
        feasible: false,
        infeasibleReason,
        cfg: cleanCfg,
        before,
        after: cleanPlan.metrics,
        changes: cleanPlan.changes,
        top3: [cleanPlan],
        searchStats: { topologiesEvaluated: topologiesAttempted.size, candidatesEvaluated, verifiedCount: verified.length },
        identicalTerrains,
        summary: infeasibleReason
      };
    };

    return { tasks, finalize };
  }
  function suggestBrakeFrogSetup(cfgLeft, cfgRight) {
    const runner = buildSuggestStepper(cfgLeft, cfgRight);
    for (let idx = 0; idx < runner.tasks.length; idx++) {
      runner.tasks[idx]();
    }
    return runner.finalize();
  }
  function suggestBrakeFrogSetupAsync(cfgLeft, cfgRight, opts = {}) {
    return new Promise((resolve, reject) => {
      try {
        const runner = buildSuggestStepper(cfgLeft, cfgRight);
        let idx = 0, lastPct = 0;
        const sliceMs = Number.isFinite(opts.sliceMs) ? opts.sliceMs : 18;
        const stepSlice = () => {
          try {
            if (opts.shouldAbort && opts.shouldAbort()) {
              resolve(null);
              return;
            }
            const tStart = Date.now();
            while (idx < runner.tasks.length) {
              runner.tasks[idx++]();
              if (Date.now() - tStart >= sliceMs) break;
            }
            if (idx < runner.tasks.length) {
              if (opts.onProgress) {
                const estTotal = Math.max(runner.tasks.length + 12, 82);
                const pct = Math.min(97, Math.max(lastPct + 1, Math.round((idx / estTotal) * 100)));
                lastPct = Math.min(97, pct);
                opts.onProgress(lastPct);
              }
              setTimeout(stepSlice, 0);
            } else {
              resolve(runner.finalize());
            }
          } catch (err) {
            reject(err);
          }
        };
        setTimeout(stepSlice, 0);
      } catch (err) {
        reject(err);
      }
    });
  }
  root.RampSim={PRESETS,OBSTACLES,TRAY_THICKNESS,BRAKE_WIDTH,BRAKE_COMPRESSION,TRAYS,DEFAULTS,clone,obstacleFor,vehicleReaches,positionRange,playRange,comparePlayRanges,syncPositionAcrossTerrains,describeTerrain,diffTerrains,measureBrakeContact,describeSetupStructured,suggestBrakeFrogSetup,suggestBrakeFrogSetupAsync,brakeBounds,brakeDxBounds,brakeEdgeDist,brakeDxFromEdgeDist,brakeEdgeDistBounds,frogAxleDistBounds,validate,terrain,ground,offsetHeight,nearest,geometry,trays,trayIdForFrog,frogX,axleDistFromX,transform,solve,worldToBodyDelta,pointToSegmentDist,pointToPolygonDist,pickDraggable,snapDragValue,diffConfigs};
  if(typeof module==='object'&&module.exports)module.exports=root.RampSim;
})(typeof window!=='undefined'?window:(typeof globalThis!=='undefined'?globalThis:{}));
