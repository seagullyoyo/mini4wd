(function(root) {
  'use strict';
  const D2R = Math.PI / 180;
  const PRESETS = [{id:'flat',name:'平地',ratio:Infinity},{id:'80',name:'小曲率',ratio:80},{id:'30',name:'中小曲率',ratio:30},{id:'6',name:'中大曲率',ratio:6},{id:'1.8',name:'大曲率',ratio:1.8}];
  // Permanent front/rear assemblies own their trays. Optional rollers do not
  // drive tray positions. Assembly offsets and roller coordinates are separate.
  const TRAY_THICKNESS = 1.5;
  const TRAYS = [
    {id:'front',name:'前托板',offset:4.4,length:22.4,thickness:TRAY_THICKNESS},
    {id:'rear',name:'后托板',offset:26.6,length:43,thickness:TRAY_THICKNESS}
  ];
  const DEFAULTS = {
    wheelDiameter:23, wheelbase:80, frameDrop:10, curvature:1/(6*80), position:0,
    mounts:[
      {id:'front',name:'前托板',lift:0,length:22.4},
      {id:'rear',name:'后托板',lift:0,length:43}
    ],
    frogs:[
      {id:'front',name:'前蛙腿',enabled:true,axleDist:22.4,diameter:8,preset:'8'},
      {id:'waist',name:'腰部蛙腿',enabled:true,axleDist:26.6,diameter:8,preset:'8'},
      {id:'rear',name:'后蛙腿',enabled:false,axleDist:50.5,diameter:8,preset:'8'}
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
  function validate(cfg) {
    const errors=[];
    function inRange(v,lo,hi,label) {if(!Number.isFinite(v)||v<lo||v>hi)errors.push(`${label}须在 ${lo}–${hi} mm 之间`);}
    inRange(cfg.wheelDiameter,5,60,'主轮外径');inRange(cfg.wheelbase,40,200,'轴距');inRange(cfg.frameDrop,0,40,'底盘下缘距离');
    if(!Number.isFinite(cfg.curvature)||cfg.curvature<0||cfg.curvature>1)errors.push('曲率 κ 须在 0–1 mm⁻¹ 之间（0 为平地）');
    if(!Number.isFinite(cfg.position)||cfg.position < -1.5||cfg.position>0.8)errors.push('沿坡位置超出范围');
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
  function terrain(cfg) {
    const R=cfg.curvature===0?Infinity:1/cfg.curvature;
    const angle=55*D2R,sn=Math.sin(angle),cs=Math.cos(angle),slope=Math.tan(angle);
    return {R,angle,sn,cs,slope,endX:R*sn,endZ:R*(1-cs),curvature:cfg.curvature};
  }
  function ground(x,t) {
    if(!Number.isFinite(t.R)||x<=0)return 0;
    if(x>=t.endX)return t.endZ+(x-t.endX)*t.slope;
    return x*x/(t.R+Math.sqrt(Math.max(0,t.R*t.R-x*x)));
  }
  // Exact offset of flat -> concave circular arc -> tangent straight slope.
  function offsetHeight(x,r,t) {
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
      const top=frameBottom+lift;
      const bottom=top-thickness;
      const z=top-thickness/2;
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
    for(const f of cfg.frogs.filter(f=>f.enabled||f.id==='front'||f.id==='rear')){
      const tray=mountedTrays.find(t=>t.id===trayIdForFrog(f.id));
      const fx=frogX(f,cfg);
      const fz=tray?tray.z:-cfg.frameDrop-TRAY_THICKNESS/2;
      if(tray){
        const anchor=clamp(fx,tray.left,tray.right);
        seg(`${f.id}-roller-arm`,`${tray.name}小轮安装臂`,anchor,tray.z,fx,fz,.4,'arm');
      }else{
        const anchor=clamp(fx,-L/2,L/2);
        seg(`${f.id}-stem`,`${f.name}竖支架`,anchor,2,anchor,fz,.4,'bracket');
        seg(`${f.id}-arm`,`${f.name}横臂`,anchor,fz,fx,fz,.4,'arm');
      }
    }
    // Convex terrain: clearance requirement along a straight segment is convex,
    // so its maximum lies at an endpoint. Endpoints + thickness are exact.
    const supports=wheels.map(w=>({x:w.x,z:w.z,r:w.r,id:w.id}));
    for(const s of segments)for(const p of [s.a,s.b])supports.push({...p,r:s.r,id:s.id});
    // A convex road's height minus an affine polygon face attains its maximum
    // at a polygon vertex. These constraints include the entire brake wedge.
    for(const poly of polygons)for(const p of poly.vertices)supports.push({...p,r:0,id:poly.id});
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
  root.RampSim={PRESETS,TRAY_THICKNESS,TRAYS,DEFAULTS,clone,validate,terrain,ground,offsetHeight,nearest,geometry,trays,trayIdForFrog,frogX,axleDistFromX,transform,solve,worldToBodyDelta,pointToSegmentDist,pointToPolygonDist,pickDraggable,snapDragValue,diffConfigs};
  if(typeof module==='object'&&module.exports)module.exports=root.RampSim;
})(typeof window!=='undefined'?window:globalThis);
