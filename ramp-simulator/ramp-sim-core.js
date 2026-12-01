(function(root) {
  'use strict';
  const D2R = Math.PI / 180;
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
    }
  ];
  // Permanent front/rear assemblies own their trays. Optional rollers do not
  // drive tray positions. Assembly offsets and roller coordinates are separate.
  const TRAY_THICKNESS = 1.5;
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
      {id:'waist',name:'腰部蛙腿',enabled:true,axleDist:26.6,diameter:8,preset:'8'},
      {id:'rear',name:'后蛙腿',enabled:false,axleDist:46,diameter:8,preset:'8'}
    ],
    brakes:[
      {id:'front',name:'前刹车海绵',enabled:false,thickness:2,thin:.3,length:14,dx:0,dz:0},
      {id:'rear',name:'后刹车海绵',enabled:false,thickness:2,thin:.3,length:14,dx:0,dz:0}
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
    if (obs.id === 'curve') {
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
    const fullF2f = flatToFlatRange(cfg, { focusOnly: false });
    const focusF2f = obs.id !== 'curve' ? flatToFlatRange(cfg, { focusOnly: true }) : fullF2f;
    if (!Number.isFinite(targetSpan) || targetSpan <= 0) {
      return { min: fullF2f.min, max: fullF2f.max };
    }
    // If comparing against a shorter ramp, trim to the focus flat-to-flat window when it fits better.
    const chosen = (obs.id !== 'curve' && targetSpan < fullF2f.max - fullF2f.min - 0.1) ? focusF2f : fullF2f;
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
    const cA = obstacleFor(cfgA).id !== 'curve' ? flatToFlatRange(cfgA, { focusOnly: true }) : fA;
    const cB = obstacleFor(cfgB).id !== 'curve' ? flatToFlatRange(cfgB, { focusOnly: true }) : fB;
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
  function validate(cfg) {
    const errors=[];
    const range=positionRange(cfg);
    function inRange(v,lo,hi,label) {if(!Number.isFinite(v)||v<lo||v>hi)errors.push(`${label}须在 ${lo}–${hi} mm 之间`);}
    inRange(cfg.wheelDiameter,5,60,'主轮外径');inRange(cfg.wheelbase,40,200,'轴距');inRange(cfg.frameDrop,0,40,'底盘下缘距离');
    if((cfg.terrainId||'curve')==='curve'&&(!Number.isFinite(cfg.curvature)||cfg.curvature<0||cfg.curvature>1))errors.push('曲率 κ 须在 0–1 mm⁻¹ 之间（0 为平地）');
    if(!Number.isFinite(cfg.position)||cfg.position<range.min-1e-6||cfg.position>range.max+1e-6)errors.push('沿坡位置超出范围');
    for(const a of cfg.mounts||[]){inRange(a.lift,-20,40,a.name+'抬高');inRange(a.length,4,120,a.name+'长度');}
    for(const f of cfg.frogs){
      if(f.enabled)inRange(f.diameter,1,60,f.name+'直径');
      if(f.enabled||f.id==='front'||f.id==='rear'){inRange(f.axleDist,-80,200,f.name+'圆心距最近车轴水平距离');}
    }
    for(const b of cfg.brakes||[])if(b.enabled){
      if(![1,2,3].includes(b.thickness))errors.push(b.name+'厚端请选择 1、2 或 3 mm');
      inRange(b.thin,0,b.thickness,b.name+'薄端');inRange(b.length,1,80,b.name+'长度');inRange(b.dx,-100,100,b.name+'前后偏移');inRange(b.dz,-30,30,b.name+'上下偏移');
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
    if(obs.id!=='curve'&&obs.segments)return buildPolylineTerrain(obs);
    const R=cfg.curvature===0?Infinity:1/cfg.curvature;
    const angle=55*D2R,sn=Math.sin(angle),cs=Math.cos(angle),slope=Math.tan(angle);
    return {kind:'curve',id:'curve',name:'自由曲率',R,angle,sn,cs,slope,endX:R*sn,endZ:R*(1-cs),curvature:cfg.curvature};
  }
  function ground(x,t) {
    if(t.kind==='polyline'){
      for(const p of t.pieces){
        if(x>=p.ax&&x<=p.bx)return p.rayStart?0:p.az+(x-p.ax)*p.slope;
      }
      const last=t.pieces[t.pieces.length-1];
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
      for(const p of t.pieces){
        const lo=p.rayStart?-Infinity:p.ax-r*p.sn;
        const hi=p.rayEnd?Infinity:p.bx-r*p.sn;
        if(x>=lo&&x<=hi){
          const zLine=(p.rayStart?0:p.az+(x-p.ax)*p.slope)+r/p.cs;
          if(zLine>h)h=zLine;
        }
      }
      for(const v of t.vertices){
        const dx=x-v.x;
        if(Math.abs(dx)<=r){
          const zArc=v.z+Math.sqrt(Math.max(0,r*r-dx*dx));
          if(zArc>h)h=zArc;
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
      let best=null,bestD=Infinity;
      for(const p of t.pieces){
        let qx,qz,nx=p.nx,nz=p.nz;
        if(p.rayStart){
          qx=Math.min(x,p.bx);qz=0;
          if(x>p.bx){const dd=Math.hypot(x-qx,z-qz);if(dd>1e-9){nx=(x-qx)/dd;nz=(z-qz)/dd;}}
        }else{
          const proj=(x-p.ax)*p.cs+(z-p.az)*p.sn;
          const u=p.rayEnd?Math.max(0,proj):clamp(proj,0,p.length);
          qx=p.ax+u*p.cs;qz=p.az+u*p.sn;
          if((u<=1e-9&&proj<0)||(!p.rayEnd&&u>=p.length-1e-9&&proj>p.length)){
            const dd=Math.hypot(x-qx,z-qz);if(dd>1e-9){nx=(x-qx)/dd;nz=(z-qz)/dd;}
          }
        }
        const d=Math.hypot(x-qx,z-qz);
        if(d<bestD){bestD=d;best={x:qx,z:qz,nx,nz};}
      }
      return {...best,distance:(z>=ground(x,t)?1:-1)*bestD};
    }
    const candidates=[{x:Math.min(x,0),z:0,nx:0,nz:1}];
    if(!Number.isFinite(t.R))return {x,z:0,nx:0,nz:1,distance:z};
    const angle=clamp(Math.atan2(x,t.R-z),0,t.angle);
    candidates.push({x:t.R*Math.sin(angle),z:t.R*(1-Math.cos(angle)),nx:-Math.sin(angle),nz:Math.cos(angle)});
    const u=Math.max(0,(x-t.endX)*t.cs+(z-t.endZ)*t.sn);
    candidates.push({x:t.endX+u*t.cs,z:t.endZ+u*t.sn,nx:-t.sn,nz:t.cs});
    let best=candidates[0],d=Infinity;
    for(const q of candidates){const dd=Math.hypot(x-q.x,z-q.z);if(dd<d){d=dd;best=q;}}
    return {...best,distance:(z>=ground(x,t)?1:-1)*d};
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
    const frogZ=f=>{const t=mountedTrays.find(tr=>tr.id===trayIdForFrog(f.id));return t?t.z:-cfg.frameDrop-TRAY_THICKNESS/2;};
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
      const tray=mountedTrays.find(t=>t.id===b.id),cx=(tray.left+tray.right)/2+b.dx,top=tray.z-tray.thickness/2+b.dz,left=cx-b.length/2,right=cx+b.length/2;
      // x grows toward the front. Front brake: rear/left thick, front/right thin.
      // Rear brake: rear/left thin, front/right thick. The bonded top is flat.
      const leftT=b.id==='front'?b.thickness:b.thin,rightT=b.id==='front'?b.thin:b.thickness;
      polygons.push({id:'brake-'+b.id,name:b.name,type:'brake',side:b.id,thickness:b.thickness,thin:b.thin,dx:b.dx,dz:b.dz,vertices:[{x:left,z:top},{x:right,z:top},{x:right,z:top-rightT},{x:left,z:top-leftT}],bonded:Math.abs(b.dz)<1e-7&&left>=tray.left-1e-7&&right<=tray.right+1e-7});
    }
    for(const f of cfg.frogs.filter(f=>f.enabled)){
      const tray=mountedTrays.find(t=>t.id===trayIdForFrog(f.id));
      const fx=frogX(f,cfg);
      const fz=tray?tray.z:-cfg.frameDrop-TRAY_THICKNESS/2;
      if(tray){
        const anchor=clamp(fx,tray.left,tray.right);
        if(Math.abs(fx-anchor)>1e-6)seg(`${f.id}-roller-arm`,`${tray.name}小轮安装臂`,anchor,tray.z,fx,fz,.4,'arm');
      }else{
        const anchor=clamp(fx,-L/2,L/2);
        seg(`${f.id}-stem`,`${f.name}竖支架`,anchor,2,anchor,fz,.4,'bracket');
        if(Math.abs(fx-anchor)>1e-6)seg(`${f.id}-arm`,`${f.name}横臂`,anchor,fz,fx,fz,.4,'arm');
      }
    }
    const supports=wheels.map(w=>({x:w.x,z:w.z,r:w.r,id:w.id}));
    const dense=(cfg.terrainId||'curve')!=='curve';
    for(const s of segments){
      if(dense){
        const len=Math.hypot(s.b.x-s.a.x,s.b.z-s.a.z),steps=Math.max(1,Math.min(16,Math.ceil(len/6)));
        for(let i=0;i<=steps;i++)supports.push({x:s.a.x+(s.b.x-s.a.x)*i/steps,z:s.a.z+(s.b.z-s.a.z)*i/steps,r:s.r,id:s.id});
      }else{
        for(const p of [s.a,s.b])supports.push({...p,r:s.r,id:s.id});
      }
    }
    for(const poly of polygons){
      if(dense){
        for(let j=0;j<poly.vertices.length;j++){
          const a=poly.vertices[j],b=poly.vertices[(j+1)%poly.vertices.length];
          const len=Math.hypot(b.x-a.x,b.z-a.z),steps=Math.max(1,Math.min(8,Math.ceil(len/5)));
          for(let i=0;i<steps;i++)supports.push({x:a.x+(b.x-a.x)*i/steps,z:a.z+(b.z-a.z)*i/steps,r:0,id:poly.id});
        }
      }else{
        for(const p of poly.vertices)supports.push({...p,r:0,id:poly.id});
      }
    }
    return {wheels,segments,polygons,supports,L};
  }
  function transform(p,pose){const c=Math.cos(pose.theta),s=Math.sin(pose.theta);return {x:pose.x+c*p.x-s*p.z,z:pose.z+s*p.x+c*p.z};}
  function solve(cfg) {
    const errors=validate(cfg);if(errors.length)return {errors};
    const t=terrain(cfg),geo=geometry(cfg),xRef=cfg.position*cfg.wheelbase;
    function height(theta) {
      const c=Math.cos(theta),s=Math.sin(theta);let h=-Infinity;
      for(const p of geo.supports){const x=xRef+c*p.x-s*p.z,z=s*p.x+c*p.z;h=Math.max(h,offsetHeight(x,p.r,t)-z);}
      return h;
    }
    const count=600,min=-75*D2R,max=75*D2R,step=(max-min)/count;
    let best=0,bestH=Infinity;
    for(let i=0;i<=count;i++){const a=min+i*step,h=height(a);if(h<bestH){best=i;bestH=h;}}
    let lo=min+Math.max(0,best-2)*step,hi=min+Math.min(count,best+2)*step;
    const ratio=(Math.sqrt(5)-1)/2;
    for(let i=0;i<55;i++){const a=hi-ratio*(hi-lo),b=lo+ratio*(hi-lo);if(height(a)<height(b))hi=b;else lo=a;}
    let theta=(lo+hi)/2;
    if(Math.abs(theta)<1e-10)theta=0;
    const pose={x:xRef,z:height(theta),theta};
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
      let dx = clamp(local.dx, -100, 100);
      let dz = clamp(local.dz, -30, 30);
      if (Math.abs(dz) <= 0.8) { dz = 0; snaps.push('贴合托板'); } else { dz = round1(dz); }
      if (Math.abs(dx) <= 0.8) { dx = 0; snaps.push('托板居中'); } else { dx = round1(dx); }
      return { dx, dz, snaps };
    }
    let x = clamp(local.x, -200, 200);
    const tray = trays(cfg).find(t => t.id === trayIdForFrog(id));
    let z = tray ? round2(tray.z) : round1(clamp(local.z, -100, 100));
    if (tray) {
      snaps.push(`与${tray.name}齐平`);
      if (Math.abs(x - tray.right) <= 0.8) { x = round2(tray.right); snaps.push('齐平托板前端'); }
      else if (Math.abs(x - tray.left) <= 0.8) { x = round2(tray.left); snaps.push('齐平托板后端'); }
      else { x = round1(x); }
    } else {
      x = round1(x);
    }
    const axleDist = round1(clamp(axleDistFromX(id, x, cfg), -80, 200));
    x = round2(frogX({ id, axleDist }, cfg));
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
      if (ne(ba.length, bb.length)) parts.push(`长${n(ba.length)}→${n(bb.length)}`);
      if (ne(ba.dx, bb.dx)) parts.push(`Δx ${n(ba.dx)}→${n(bb.dx)}`);
      if (ne(ba.dz, bb.dz)) parts.push(`Δz ${n(ba.dz)}→${n(bb.dz)}`);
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
    if (obs.id !== 'curve') {
      const segs = (obs.segments || []).map(s => (s.deltaDeg > 0 ? '+' : '') + s.deltaDeg + '°').join(' / ');
      return segs ? `${obs.name} (${segs})` : obs.name;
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
  function measureBrakeContact(cfg, range, samples = 40) {
    const L = Number.isFinite(cfg.wheelbase) ? cfg.wheelbase : DEFAULTS.wheelbase;
    const span = Math.max(0, (range.max - range.min) * L);
    let touch = 0, dual = 0, minGap = Infinity;
    for (let i = 0; i < samples; i++) {
      const pos = samples > 1 ? range.min + (range.max - range.min) * i / (samples - 1) : range.min;
      const s = solve({ ...cfg, position: pos });
      const brakes = (s.polygons || []).filter(p => p.type === 'brake');
      let cnt = 0;
      for (const b of brakes) {
        if (b.touching) cnt++;
        if (b.gap < minGap) minGap = b.gap;
      }
      if (cnt > 0) touch++;
      if (cnt >= 2) dual++;
    }
    const ratio = touch / samples;
    return {
      ratio,
      dualRatio: dual / samples,
      contactLength: ratio * span,
      totalLength: span,
      minGap: Number.isFinite(minGap) ? minGap : Infinity
    };
  }
  function scoreBrakeMetrics(mA, mB, bondedCount, activeParts, opts = {}) {
    const normMm = Math.max(mA.totalLength, mB.totalLength, 200);
    const leftNorm = mA.contactLength / normMm;
    const rightNorm = mB.contactLength / normMm;
    const strictZero = Boolean(opts.strictZeroRight);
    const zeroRightBonus = mB.ratio === 0 ? (strictZero ? 110 : 45) + 14 * Math.min(0.8, mB.minGap) : 0;
    const rightPenalty = mB.ratio > 0 ? (strictZero ? 950 * rightNorm + 180 * mB.ratio : 380 * rightNorm + 65 * mB.ratio) : 0;
    const leftReward = 260 * leftNorm + 90 * mA.ratio + 25 * mA.dualRatio;
    const noLeftPenalty = mA.ratio === 0 ? 80 + 25 * Math.min(3, mA.minGap) : 0;
    return leftReward - rightPenalty + zeroRightBonus - noLeftPenalty + 1.5 * bondedCount - 0.8 * activeParts;
  }
  function fastBrakeEval(cfg, tA, rA, tB, rB, samples, scoreOpts = {}) {
    const rMain = cfg.wheelDiameter / 2;
    const mountedTrays = trays(cfg);
    const fT = mountedTrays[0], rT = mountedTrays[1];
    for (const f of cfg.frogs) {
      if (!f.enabled) continue;
      const tr = f.id === 'front' ? fT : rT;
      if (f.diameter / 2 - tr.z > rMain - 0.05) return null;
    }
    let hasBrake = false, bondedCount = 0, activeParts = 0;
    for (const f of cfg.frogs) if (f.enabled) activeParts++;
    for (const b of cfg.brakes) {
      if (!b.enabled) continue;
      hasBrake = true;
      activeParts++;
      const tr = b.id === 'front' ? fT : rT;
      const lowZ = tr.bottom + b.dz - Math.max(b.thickness, b.thin);
      if (lowZ < -rMain + 0.15) return null;
      if (Math.abs(b.dz) < 1e-7) bondedCount++;
    }
    if (!hasBrake) return null;

    const geoA = geometry({ ...cfg, terrainId: tA.id });
    const geoB = tA.kind === tB.kind ? geoA : geometry({ ...cfg, terrainId: tB.id });
    const brakes = geoA.polygons.filter(p => p.type === 'brake');
    const L = cfg.wheelbase;

    function evalOne(geo, t, rng) {
      const supports = geo.supports.filter(s => !(s.id === 'frame-top' && s.z > 0));
      const nSup = supports.length;
      let touch = 0, dual = 0, minGap = Infinity;
      const isPoly = t.kind === 'polyline';
      const hardMin = isPoly ? -12 * D2R : -6 * D2R;
      const hardMax = isPoly ? 26 * D2R : 62 * D2R;
      const gr = 0.6180339887498949;
      let prevTheta = null;
      for (let i = 0; i < samples; i++) {
        const pos = samples > 1 ? rng.min + (rng.max - rng.min) * i / (samples - 1) : rng.min;
        const xRef = pos * L;
        const minA = prevTheta === null ? hardMin : Math.max(hardMin, prevTheta - 16 * D2R);
        const maxA = prevTheta === null ? hardMax : Math.min(hardMax, prevTheta + 16 * D2R);
        const count = prevTheta === null ? 20 : 10;
        const step = (maxA - minA) / count;
        let best = 0, bestH = Infinity;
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
        let lo = minA + Math.max(0, best - 2) * step, hi = minA + Math.min(count, best + 2) * step;
        for (let k = 0; k < 12; k++) {
          const a = hi - gr * (hi - lo), b = lo + gr * (hi - lo);
          const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
          let ha = -Infinity, hb = -Infinity;
          for (let j = 0; j < nSup; j++) {
            const p = supports[j];
            const va = offsetHeight(xRef + ca * p.x - sa * p.z, p.r, t) - (sa * p.x + ca * p.z);
            const vb = offsetHeight(xRef + cb * p.x - sb * p.z, p.r, t) - (sb * p.x + cb * p.z);
            if (va > ha) ha = va;
            if (vb > hb) hb = vb;
          }
          if (ha < hb) hi = b; else lo = a;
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
        let bTouch = 0;
        for (let bi = 0; bi < brakes.length; bi++) {
          const verts = brakes[bi].vertices;
          let bGap = Infinity;
          for (let vi = 0; vi < verts.length; vi++) {
            const v = verts[vi];
            const d = nearest(xRef + c * v.x - s * v.z, zPose + s * v.x + c * v.z, t).distance;
            if (d < bGap) bGap = d;
          }
          if (isPoly && verts.length >= 4) {
            const mx = (verts[2].x + verts[3].x) / 2, mz = (verts[2].z + verts[3].z) / 2;
            const dMid = nearest(xRef + c * mx - s * mz, zPose + s * mx + c * mz, t).distance;
            if (dMid < bGap) bGap = dMid;
          }
          if (bGap <= 0.005) bTouch++;
          if (bGap < minGap) minGap = bGap;
        }
        if (bTouch > 0) touch++;
        if (bTouch >= 2) dual++;
      }
      const spanMm = Math.max(1, (rng.max - rng.min) * L);
      const ratio = touch / samples;
      return { ratio, dualRatio: dual / samples, contactLength: ratio * spanMm, totalLength: spanMm, minGap };
    }

    const mA = evalOne(geoA, tA, rA), mB = evalOne(geoB, tB, rB);
    return { score: scoreBrakeMetrics(mA, mB, bondedCount, activeParts, scoreOpts), mA, mB };
  }
  function topoSignature(cfg) {
    const fm = (cfg.frogs[0].enabled ? 1 : 0) | (cfg.frogs[1].enabled ? 2 : 0) | (cfg.frogs[2].enabled ? 4 : 0);
    const bm = (cfg.brakes[0].enabled ? 1 : 0) | (cfg.brakes[1].enabled ? 2 : 0);
    return `${fm}-${bm}`;
  }
  function describeSetupStructured(cfg, mA, mB, flatMinGap) {
    const n = v => Number(v).toFixed(2).replace(/\.?0+$/, '');
    const pct = v => `${Math.round(v * 100)}%`;
    const brakes = (cfg.brakes || []).map(b => {
      if (!b.enabled) {
        return { id: b.id, name: b.name, enabled: false, summary: '不粘贴（关闭）' };
      }
      const profileLabel = Math.abs(b.thickness - b.thin) < 1e-6
        ? `平厚 ${n(b.thickness)} mm`
        : `${b.id === 'front' ? '前薄后厚' : '前厚后薄'}（厚 ${n(b.thickness)} / 薄 ${n(b.thin)} mm）`;
      const posParts = [];
      if (Math.abs(b.dx) >= 0.05) posParts.push(`Δx ${b.dx > 0 ? '+' : ''}${n(b.dx)} mm`);
      if (Math.abs(b.dz) >= 0.05) posParts.push(`Δz ${b.dz > 0 ? '+' : ''}${n(b.dz)} mm`);
      const positionLabel = posParts.length ? posParts.join('，') : '默认贴合托板中心';
      return {
        id: b.id,
        name: b.name,
        enabled: true,
        thickness: b.thickness,
        thin: b.thin,
        length: b.length,
        dx: b.dx,
        dz: b.dz,
        profileLabel,
        positionLabel,
        summary: `${profileLabel} · 长 ${n(b.length)} mm · ${positionLabel}`
      };
    });
    const frogs = (cfg.frogs || []).map(f => {
      const axleName = f.id === 'front' ? '前轴' : '后轴';
      if (!f.enabled) {
        return { id: f.id, name: f.name, enabled: false, axleName, summary: '不安装（关闭）' };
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
    const activeBrakes = brakes.filter(b => b.enabled).map(b => b.name).join(' + ');
    const activeFrogs = frogs.filter(f => f.enabled).map(f => f.name).join(' + ') || '不装蛙腿';
    const rText = mB.ratio === 0 ? `右侧 0% 接触（最小间隙 ${n(mB.minGap)} mm）` : `右侧仅 ${pct(mB.ratio)}（约 ${Math.round(mB.contactLength)} mm）`;
    const reason = `采用 ${activeBrakes} 配合 ${activeFrogs}：左侧达到 ${pct(mA.ratio)} 有效刹车（约 ${Math.round(mA.contactLength)} mm），${rText}，平地最低间隙 ${n(flatMinGap)} mm。`;
    return { brakes, frogs, flatMinGap, reason };
  }
  function suggestBrakeFrogSetup(cfgLeft, cfgRight) {
    const base = clone(cfgLeft);
    const tA = terrain(cfgLeft), tB = terrain(cfgRight);
    const identicalTerrains = diffTerrains(cfgLeft, cfgRight).length === 0;
    const rA = playRange(cfgLeft), rB = playRange(cfgRight);
    const mountedTrays = trays(base);
    const frontTray = mountedTrays.find(t => t.id === 'front');
    const rearTray = mountedTrays.find(t => t.id === 'rear');
    const fSpan = Math.max(8, frontTray.right - frontTray.left);
    const rSpan = Math.max(8, rearTray.right - rearTray.left);
    const fLenMax = Math.min(28, Math.round(fSpan * 2) / 2);
    const rLenMax = Math.min(22, Math.round(rSpan * 2) / 2);
    const L = base.wheelbase;
    const fLen = frontTray.right - L / 2, rLen = -L / 2 - rearTray.left;

    // Stage 1: Exhaustive 24-topology sweep (8 frog masks x 3 brake masks)
    const byTopo = new Map();
    const brakeProtos = [
      [3, 0.3, 0, 0],
      [3, 3, 0, 0],
      [2, 0.3, 4, 0],
      [2, 2, -4, 0],
      [1, 1, 0, 0]
    ];
    let candidatesEvaluated = 0;

    // Seed with user's current config (enabling front brake if none)
    const curSeed = clone(base);
    if (!curSeed.brakes.some(b => b.enabled)) curSeed.brakes[0].enabled = true;
    const curEv = fastBrakeEval(curSeed, tA, rA, tB, rB, 14);
    candidatesEvaluated++;
    if (curEv) byTopo.set(topoSignature(curSeed), { topoKey: topoSignature(curSeed), cfg: curSeed, ev: curEv });

    for (let fm = 0; fm < 8; fm++) {
      const fOn = !!(fm & 1), wOn = !!(fm & 2), rOn = !!(fm & 4);
      for (let bm = 1; bm <= 3; bm++) {
        const fbOn = !!(bm & 1), rbOn = !!(bm & 2);
        const topoKey = `${fm}-${bm}`;
        for (const fd of (fm === 0 ? [8] : [8, 6])) {
          for (const bp of brakeProtos) {
            const c = clone(base);
            c.frogs[0] = { ...c.frogs[0], enabled: fOn, diameter: fd, preset: String(fd), axleDist: Math.max(14, Math.round(fLen)) };
            c.frogs[1] = { ...c.frogs[1], enabled: wOn, diameter: fd, preset: String(fd), axleDist: Math.max(18, Math.round(-L / 2 - rearTray.right)) };
            c.frogs[2] = { ...c.frogs[2], enabled: rOn, diameter: fd, preset: String(fd), axleDist: Math.max(34, Math.round(rLen)) };
            c.brakes[0] = { ...c.brakes[0], enabled: fbOn, thickness: bp[0], thin: bp[1], length: Math.min(16, fLenMax), dx: bp[2], dz: bp[3] };
            c.brakes[1] = { ...c.brakes[1], enabled: rbOn, thickness: bp[0], thin: bp[1], length: Math.min(16, rLenMax), dx: -bp[2], dz: bp[3] };
            const ev = fastBrakeEval(c, tA, rA, tB, rB, 14);
            candidatesEvaluated++;
            if (!ev) continue;
            const prev = byTopo.get(topoKey);
            if (!prev || ev.score > prev.ev.score) byTopo.set(topoKey, { topoKey, cfg: c, ev });
          }
        }
      }
    }
    const rankedTopos = [...byTopo.values()].sort((a, b) => b.ev.score - a.ev.score);

    // Stage 2: Coordinate ascent on top 6 topologies + zero-right Pareto branch
    const branches = rankedTopos.slice(0, 6).map(item => ({ seed: item.cfg, scoreOpts: {} }));
    const zeroSeed = rankedTopos.find(x => x.ev.mB.ratio === 0 && x.ev.mA.ratio > 0) || rankedTopos[0];
    if (zeroSeed) branches.push({ seed: zeroSeed.cfg, scoreOpts: { strictZeroRight: true } });

    const frogDists = [
      [12, 18, 24, Math.max(14, Math.round(fLen - 4)), Math.max(16, Math.round(fLen)), Math.round(fLen + 4)],
      [16, 22, 26.6, 32, Math.max(20, Math.round(rLen - 6))],
      [32, 38, Math.max(32, Math.round(rLen - 4)), Math.max(34, Math.round(rLen)), Math.round(rLen + 4)]
    ];
    const refined = [];
    for (const branch of branches) {
      let cur = clone(branch.seed);
      let curEv = fastBrakeEval(cur, tA, rA, tB, rB, 22, branch.scoreOpts);
      candidatesEvaluated++;
      if (!curEv) continue;
      for (let round = 0; round < 2; round++) {
        let improved = false;
        const tryMut = fn => {
          const next = clone(cur);
          fn(next);
          if (validate(next).length) return;
          const ev = fastBrakeEval(next, tA, rA, tB, rB, 22, branch.scoreOpts);
          candidatesEvaluated++;
          if (ev && ev.score > curEv.score + 0.05) { cur = next; curEv = ev; improved = true; }
        };
        for (let i = 0; i < 3; i++) {
          if (!cur.frogs[i].enabled) continue;
          for (const d of [5, 6, 8]) tryMut(n => { n.frogs[i].diameter = d; n.frogs[i].preset = String(d); });
          for (const ad of frogDists[i]) tryMut(n => { n.frogs[i].axleDist = ad; });
          const baseAd = cur.frogs[i].axleDist;
          for (const dAd of [-2, -1, 1, 2]) tryMut(n => { n.frogs[i].axleDist = Math.round((baseAd + dAd) * 10) / 10; });
        }
        for (let i = 0; i < 2; i++) {
          if (!cur.brakes[i].enabled) continue;
          for (const th of [1, 2, 3]) tryMut(n => { n.brakes[i].thickness = th; n.brakes[i].thin = Math.min(n.brakes[i].thin, th); });
          const th = cur.brakes[i].thickness;
          for (const tn of [0.3, Math.min(1, th), Math.min(2, th), th]) tryMut(n => { n.brakes[i].thin = tn; });
          const maxLen = i === 0 ? fLenMax : rLenMax;
          for (const len of [6, 10, 14, 18, 22, maxLen]) tryMut(n => { n.brakes[i].length = Math.max(4, Math.min(maxLen, len)); });
          for (const dx of [-12, -8, -4, 0, 4, 8, 12]) tryMut(n => { n.brakes[i].dx = dx; });
          for (const dz of [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 1.0]) tryMut(n => { n.brakes[i].dz = dz; });
        }
        if (!improved) break;
      }
      // Prune redundant frogs/brakes that do not meaningfully help the objective
      for (let i = 0; i < 3; i++) {
        if (!cur.frogs[i].enabled) continue;
        const pruned = clone(cur); pruned.frogs[i].enabled = false;
        const ev = fastBrakeEval(pruned, tA, rA, tB, rB, 22, branch.scoreOpts);
        candidatesEvaluated++;
        if (ev && ev.score >= curEv.score - 0.1) { cur = pruned; curEv = ev; }
      }
      for (let i = 0; i < 2; i++) {
        if (!cur.brakes[i].enabled) continue;
        const pruned = clone(cur); pruned.brakes[i].enabled = false;
        const ev = fastBrakeEval(pruned, tA, rA, tB, rB, 22, branch.scoreOpts);
        candidatesEvaluated++;
        if (ev && ev.score >= curEv.score - 0.1) { cur = pruned; curEv = ev; }
      }
      refined.push(cur);
    }

    // Also include top few raw stage-1 seeds as fallback diversity pool
    for (const item of rankedTopos.slice(0, 8)) refined.push(item.cfg);

    // Stage 3: Exact full-solver verification (N=48) & diverse Top 3 selection
    const seenCfg = new Set();
    const verified = [];
    for (const c of refined) {
      const key = JSON.stringify([c.frogs, c.brakes]);
      if (seenCfg.has(key)) continue;
      seenCfg.add(key);
      if (validate(c).length) continue;
      const flat = solve({ ...c, terrainId: 'curve', curvature: 0, position: 0 });
      if (flat.mainGrounded < 2) continue;
      const flatBrakes = flat.polygons.filter(p => p.type === 'brake');
      if (!flatBrakes.length) continue;
      const flatMinGap = Math.min(...flatBrakes.map(p => p.gap));
      if (flatMinGap < 0.1) continue;

      const cfgA = { ...c, terrainId: cfgLeft.terrainId, curvature: cfgLeft.curvature };
      const cfgB = { ...c, terrainId: cfgRight.terrainId, curvature: cfgRight.curvature };
      const mA = measureBrakeContact(cfgA, playRange(cfgA), 48);
      const mB = measureBrakeContact(cfgB, playRange(cfgB), 48);
      const bonded = c.brakes.filter(b => b.enabled && Math.abs(b.dz) < 1e-7).length;
      const active = c.frogs.filter(f => f.enabled).length + c.brakes.filter(b => b.enabled).length;
      const exactScore = scoreBrakeMetrics(mA, mB, bonded, active);
      verified.push({
        cfg: clone(c),
        topo: topoSignature(c),
        metrics: { left: mA, right: mB },
        flatMinGap,
        score: exactScore
      });
    }
    verified.sort((a, b) => b.score - a.score);

    const picked = [];
    const usedTopos = new Set();
    const outcomeKey = v => `${v.topo}|${Math.round(v.metrics.left.contactLength)}|${Math.round(v.metrics.right.contactLength)}`;
    const usedOutcomes = new Set();
    for (const v of verified) {
      if (picked.length >= 3) break;
      if (!usedTopos.has(v.topo) && !usedOutcomes.has(outcomeKey(v))) {
        picked.push(v);
        usedTopos.add(v.topo);
        usedOutcomes.add(outcomeKey(v));
      }
    }
    // Ensure a strict zero-right alternative is surfaced in Top 3 if available
    const bestZeroRight = verified.find(v => v.metrics.right.ratio === 0 && v.metrics.left.ratio > 0);
    if (bestZeroRight && !picked.includes(bestZeroRight) && picked.length >= 2) {
      picked[2] = bestZeroRight;
    }
    for (const v of verified) {
      if (picked.length >= 3) break;
      if (!picked.includes(v)) picked.push(v);
    }
    picked.sort((a, b) => b.score - a.score);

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
    const before = {
      left: measureBrakeContact(cfgLeft, rA, 48),
      right: measureBrakeContact(cfgRight, rB, 48)
    };
    const after = top1 ? top1.metrics : before;
    const pct = v => `${Math.round(v * 100)}%`;
    const summary = identicalTerrains
      ? '当前左右两侧坡面相同，建议先切换不同坡道/曲率再生成差异化方案。'
      : `左侧刹车接触 ${pct(before.left.ratio)} → ${pct(after.left.ratio)}，右侧刹车接触 ${pct(before.right.ratio)} → ${pct(after.right.ratio)}。`;

    return {
      cfg: top1 ? top1.cfg : clone(base),
      before,
      after,
      changes: top1 ? top1.changes : [],
      top3,
      searchStats: { topologiesEvaluated: byTopo.size, candidatesEvaluated, verifiedCount: verified.length },
      identicalTerrains,
      summary
    };
  }
  root.RampSim={PRESETS,OBSTACLES,TRAY_THICKNESS,TRAYS,DEFAULTS,clone,obstacleFor,positionRange,playRange,comparePlayRanges,syncPositionAcrossTerrains,describeTerrain,diffTerrains,measureBrakeContact,suggestBrakeFrogSetup,validate,terrain,ground,offsetHeight,nearest,geometry,trays,trayIdForFrog,frogX,axleDistFromX,transform,solve,worldToBodyDelta,pointToSegmentDist,pointToPolygonDist,pickDraggable,snapDragValue,diffConfigs};
  if(typeof module==='object'&&module.exports)module.exports=root.RampSim;
})(typeof window!=='undefined'?window:globalThis);
