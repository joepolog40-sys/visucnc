/* VisuCNC — visualiseur WebGL2, sans bibliothèque externe.
   1) Chaque mouvement d'outil est dessiné dans deux cartes de hauteur (dessus, dessous) : la matière restante.
   2) Un lancer de rayons affiche le panneau moins ces cartes, moins les perçages de chant (cylindres exacts). */
(function () {
  'use strict';
  const VS_H = `#version 300 es
  in vec4 a; uniform vec4 uS; uniform float uT, uF; flat out float vId; out float vZ;
  void main(){ float h=clamp(a.z/uT,0.,1.); if(uF>.5) h=1.-h; vZ=h; vId=a.w; gl_Position=vec4((a.x-uS.x)/uS.z*2.-1.,(a.y-uS.y)/uS.w*2.-1.,h*1.98-.99,1.); }`;
  const FS_H = `#version 300 es
  precision highp float; flat in float vId; in float vZ; out vec4 o;
  void main(){ float v=floor(vZ*65535.+.5), i=vId+1.; o=vec4(floor(v/256.),mod(v,256.),floor(i/256.),mod(i,256.))/255.; }`;
  const VS_Q = `#version 300 es
  void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;
  const FS_R = `#version 300 es
  precision highp float; precision highp sampler2D;
  uniform sampler2D uTop,uBot,uCyl; uniform int uN,uSteps; uniform mat4 uVP,uIV; uniform vec3 uEye; uniform vec2 uR;
  uniform vec4 uS; uniform float uT,uCyT; uniform vec4 uClip; uniform float uPick,uSel,uTint; uniform vec3 uWood,uCore,uAcc,uKinds[6]; uniform sampler2D uKind; uniform float uNOps;
  out vec4 o;
  vec4 raw(sampler2D s,vec2 p){ return texelFetch(s,clamp(ivec2((p-uS.xy)/uS.zw*vec2(textureSize(s,0))),ivec2(0),textureSize(s,0)-1),0)*255.; }
  float hh(vec4 t){ return (floor(t.x+.5)*256.+floor(t.y+.5))/65535.; }
  float idOf(vec4 t){ return floor(t.z+.5)*256.+floor(t.w+.5); }
  float top(vec2 p){ float h=hh(raw(uTop,p)); return h>.99999?uT+1.:h*uT; }
  float bot(vec2 p){ float h=hh(raw(uBot,p)); return h>.99999?-1.:(1.-h)*uT; }
  vec3 ca[8],cu[8]; vec4 ci[8]; int nc=0;      // ci : t0,t1,rayon,id
  bool gone(vec3 p,float t){
    if(p.z>top(p.xy)-1e-4*uT||p.z<bot(p.xy)+1e-4*uT) return true;
    for(int i=0;i<nc;i++) if(t>ci[i].x&&t<ci[i].y) return true; return false; }
  void main(){
    vec2 q=gl_FragCoord.xy/uR*2.-1.; vec4 w=uIV*vec4(q,1.,1.); vec3 E=uEye,D=normalize(w.xyz/w.w-E);
    vec3 lo=vec3(uClip.xy,0.),hi=vec3(uClip.zw,uT),i3=1./D,a=(lo-E)*i3,b=(hi-E)*i3,mn=min(a,b),mx=max(a,b);
    float t0=max(max(mn.x,mn.y),mn.z),t1=min(min(mx.x,mx.y),mx.z); if(t1<=max(t0,0.)) discard; t0=max(t0,0.);
    for(int k=0;k<uN&&nc<8;k++){                      // intervalles exacts rayon / cylindre
      vec4 A=texelFetch(uCyl,ivec2(0,k),0),U=texelFetch(uCyl,ivec2(1,k),0); vec3 u=U.xyz,m=E-A.xyz; float len=U.w,r=A.w;
      float dd=dot(D,u),md=dot(m,u); vec3 dp=D-u*dd,mp=m-u*md; float qa=dot(dp,dp),qb=dot(mp,dp),qc=dot(mp,mp)-r*r,s0,s1;
      if(qa<1e-9){ if(qc>0.) continue; s0=-1e9;s1=1e9; } else { float h=qb*qb-qa*qc; if(h<=0.) continue; h=sqrt(h); s0=(-qb-h)/qa; s1=(-qb+h)/qa; }
      if(abs(dd)<1e-7){ if(md<0.||md>len) continue; } else { float c0=(0.-md)/dd,c1=(len-md)/dd; s0=max(s0,min(c0,c1)); s1=min(s1,max(c0,c1)); }
      if(s1<=max(s0,t0)||s0>=t1) continue; ca[nc]=A.xyz; cu[nc]=u; ci[nc]=vec4(s0,s1,r,float(k)); nc++; }
    float e=1e-4*(t1-t0)+1e-4,t=t0+e; vec3 p=E+D*t,N=vec3(0.); float id=0.; bool cut=false;
    if(!gone(p,t)){ N=t0==mn.x?vec3(-sign(D.x),0,0):t0==mn.y?vec3(0,-sign(D.y),0):vec3(0,0,-sign(D.z)); }
    else {
      cut=true; float st=(t1-t0)/float(uSteps),pt=t; bool hit=false;
      for(int k=0;k<uSteps;k++){ pt=t; t+=st; if(t>=t1) t=t1-e*.5; p=E+D*t; if(!gone(p,t)){ hit=true; break; } if(t>=t1-e) break; }
      if(!hit) discard;
      float A=pt,B=t; for(int k=0;k<12;k++){ float m=(A+B)*.5; if(gone(E+D*m,m)) A=m; else B=m; }
      t=B; p=E+D*t; vec3 pv=E+D*A; float bd=1e9; int bi=-1;
      for(int i=0;i<nc;i++){ float d=abs(t-ci[i].y); if(d<bd){bd=d;bi=i;} }
      if(bi>=0&&bd<st*.02+.01){
        vec3 m=p-ca[bi]; float al=dot(m,cu[bi]); vec3 rd=m-cu[bi]*al; float L=texelFetch(uCyl,ivec2(1,int(ci[bi].w+.5)),0).w;
        N=(length(rd)<ci[bi].z*.985&&al>L-.05)?-cu[bi]:-normalize(rd); id=texelFetch(uCyl,ivec2(2,int(ci[bi].w+.5)),0).x+1.;
      } else {
        vec4 rt=raw(uTop,pv.xy),rb=raw(uBot,pv.xy); bool fromTop=pv.z>hh(rt)*uT-2e-4*uT; id=fromTop?idOf(rt):idOf(rb);
        vec2 px=uS.zw/vec2(textureSize(uTop,0)); float fl=fromTop?top(p.xy)-p.z:p.z-bot(p.xy);
        if(abs(fl)<.004*uT+.02){
          vec2 k=px*2.; float gx=fromTop?top(p.xy+vec2(k.x,0))-top(p.xy-vec2(k.x,0)):bot(p.xy+vec2(k.x,0))-bot(p.xy-vec2(k.x,0));
          float gy=fromTop?top(p.xy+vec2(0,k.y))-top(p.xy-vec2(0,k.y)):bot(p.xy+vec2(0,k.y))-bot(p.xy-vec2(0,k.y));
          vec2 g=vec2(gx,gy)/(2.*k); if(length(g)>1.5) g=vec2(0.); N=normalize(vec3(-g,1.)); if(!fromTop) N=-N;
        } else {
          vec2 g=vec2(0.); for(int k=0;k<16;k++){ float an=6.2831853*float(k)/16.; vec2 d=vec2(cos(an),sin(an)); for(float m=1.5;m<5.;m+=1.5){ float v=fromTop?top(p.xy+d*px*m):uT-bot(p.xy+d*px*m); g+=d*v; } }
          N=length(g)>1e-6?vec3(-normalize(g),0.):vec3(-sign(D.x),0,0);
        } } }
    if(uPick>.5){ o=vec4(mod(id,256.),floor(id/256.),cut?1.:0.,255.)/255.; return; }
    if(dot(N,D)>0.) N=-N;
    vec3 base; bool face=!cut&&abs(N.z)>.5;
    float gr=sin(p.y*.55+sin(p.x*.011+p.y*.03)*3.)*.5+sin(p.y*1.9+sin(p.x*.02)*2.)*.25;
    base=face?uWood*(1.+.028*gr):uCore*(1.+.05*fract(sin(dot(floor(p*1.1),vec3(12.9,78.2,37.7)))*43758.5)-.025);
    if(cut&&id>.5){
      float kd=texelFetch(uKind,ivec2(int(mod(id-1.,1024.)),int((id-1.)/1024.)),0).x*255.;
      base=mix(base,uKinds[int(kd+.5)],uTint*(abs(N.z)>.5?.72:.5)); if(abs(id-1.-uSel)<.5) base=mix(base,uAcc,.8); }
    vec3 L1=normalize(vec3(-.35,-.55,1.)); float di=abs(N.z)>.5?(N.z>0.?.93:.62):.58+.3*max(0.,dot(N,normalize(vec3(L1.xy,.2))));
    float sh=1.;
    if(cut&&N.z>.5){ float d=uT-p.z; float r=max(d*.45,.6),oc=0.; for(int k=0;k<8;k++){ float an=.785398*float(k); float h=top(p.xy+vec2(cos(an),sin(an))*r); oc+=clamp((h-p.z)/max(r,.1),0.,1.); } sh=1.-.38*oc/8.; if(top(p.xy-vec2(.35,.55)*d*.9*1.)>p.z+d*.5) sh*=.86; }
    else if(cut) sh=.9-.22*clamp((uT-p.z)/uT,0.,1.);
    vec3 c=base*di*sh;
    if(face){ float z=distance(E,p)*1.1/uR.y; float ed=0.; for(int k=0;k<4;k++){ vec2 d=vec2(k==0?1.:k==1?-1.:0.,k==2?1.:k==3?-1.:0.)*z; if(N.z>0.?top(p.xy+d)<uT*.995:bot(p.xy+d)>uT*.005) ed=1.; } c*=1.-.45*ed; }
    vec3 dl=min(abs(p-lo),abs(p-hi)); float z2=distance(E,p)*1.2/uR.y; if(!cut&&(dl.x<z2?1:0)+(dl.y<z2?1:0)+(dl.z<z2?1:0)>1) c*=.6;
    o=vec4(pow(c,vec3(1.)),1.); vec4 cp=uVP*vec4(p,1.); gl_FragDepth=cp.z/cp.w*.5+.5; }`;
  const VS_L = `#version 300 es
  in vec3 a; in float k; uniform mat4 uVP; uniform float uB; uniform vec3 uE; flat out float vK;
  void main(){ gl_Position=uVP*vec4(a+normalize(uE-a)*uB,1.); vK=k; }`;
  const FS_L = `#version 300 es
  precision highp float; flat in float vK; uniform vec3 uC,uC2; uniform float uSel,uAl; out vec4 o;
  void main(){ bool s=uSel>=0.&&abs(vK-uSel)<.5; o=vec4(s?uC2:uC,s?1.:uAl); }`;
  const VS_T = `#version 300 es
  in vec3 a; in vec3 n; uniform mat4 uVP; uniform vec3 uP,uU,uV,uW; uniform vec2 uD; out vec3 vN;
  void main(){ vec3 p=uP+(uU*a.x+uV*a.y)*uD.x+uW*a.z*uD.y; vN=uU*n.x+uV*n.y+uW*n.z; gl_Position=uVP*vec4(p,1.); }`;
  const FS_T = `#version 300 es
  precision highp float; in vec3 vN; uniform vec3 uC; out vec4 o; void main(){ float d=.55+.45*max(0.,dot(normalize(vN),normalize(vec3(-.4,-.5,.8)))); o=vec4(uC*d,.82); }`;
  const M4 = {
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
    persp(f, a, n, z) { const t = 1 / Math.tan(f / 2); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (z + n) / (n - z), -1, 0, 0, 2 * z * n / (n - z), 0]); },
    look(e, c, u) {
      const s = (a, b) => a.map((v, i) => v - b[i]), nr = a => { const l = Math.hypot(...a); return a.map(v => v / l); }, x = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const f = nr(s(c, e)), r = nr(x(f, u)), q = x(r, f); return { m: new Float32Array([r[0], q[0], -f[0], 0, r[1], q[1], -f[1], 0, r[2], q[2], -f[2], 0, -d(r, e), -d(q, e), d(f, e), 1]), r, u: q, f };
    },
    inv(m) {
      const a = Array.from(m), o = new Array(16), b = []; for (let i = 0; i < 4; i++) { b.push([a[i], a[4 + i], a[8 + i], a[12 + i], i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, i === 3 ? 1 : 0]); }
      for (let c = 0; c < 4; c++) { let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(b[r][c]) > Math.abs(b[p][c])) p = r;[b[c], b[p]] = [b[p], b[c]]; const d = b[c][c]; for (let k = 0; k < 8; k++) b[c][k] /= d; for (let r = 0; r < 4; r++) if (r !== c) { const f = b[r][c]; for (let k = 0; k < 8; k++) b[r][k] -= f * b[c][k]; } }
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = b[r][4 + c]; return new Float32Array(o);
    }
  };
  const KINDS = ['percage', 'chant', 'fraisage', 'rainure', 'poche', 'autre'];

  CNC.Viewer = class {
    constructor(canvas, onChange) {
      this.cv = canvas; this.onChange = onChange || (() => { }); const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false });
      if (!gl) throw new Error('WebGL 2 indisponible');
      this.cam = { yaw: -.55, pitch: .85, dist: 900, c: [0, 0, 0] }; this.sel = -1; this.paths = true; this.tint = 1; this.rawView = true; this.time = 0; this.build = null; this.quality = 260;
      this.colors = { wood: [.86, .73, .55], core: [.72, .57, .4], acc: [.05, .36, 1], line: [.1, .1, .12], tool: [.55, .58, .62], kinds: [[.16, .5, .73], [.5, .36, .7], [.93, .55, .14], [.2, .6, .42], [.83, .3, .42], [.5, .5, .5]] };
      this.init(); this.controls();
      canvas.addEventListener('webglcontextlost', e => e.preventDefault());
      canvas.addEventListener('webglcontextrestored', () => { this.init(); if (this.job) this.load(this.job, this.build, true); });
      this.ro = new ResizeObserver(() => this.draw()); this.ro.observe(canvas);
    }
    prog(v, f) {
      const gl = this.gl, p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const k = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[k] = gl.getUniformLocation(p, k); } return { p, u };
    }
    init() {
      const gl = this.gl; this.pH = this.prog(VS_H, FS_H); this.pR = this.prog(VS_Q, FS_R); this.pL = this.prog(VS_L, FS_L); this.pT = this.prog(VS_T, FS_T);
      this.empty = gl.createVertexArray(); this.maps = null;
      const mk = (pr, defs) => { const v = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); const st = defs.reduce((a, d) => a + d[1], 0) * 4; let o = 0; for (const [n, c] of defs) { const l = gl.getAttribLocation(pr.p, n); if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, c, gl.FLOAT, false, st, o); } o += c * 4; } gl.bindVertexArray(null); return { v, b, n: 0 }; };
      this.gH = mk(this.pH, [['a', 4]]); this.gP = mk(this.pH, [['a', 4]]); this.gL = mk(this.pL, [['a', 3], ['k', 1]]); this.gA = mk(this.pL, [['a', 3], ['k', 1]]); this.gT = mk(this.pT, [['a', 3], ['n', 3]]);
      const t = [], N = 40, P = (i, z) => [Math.cos(i * 2 * Math.PI / N), Math.sin(i * 2 * Math.PI / N), z];
      for (let i = 0; i < N; i++) { const a = P(i, 0), b = P(i + 1, 0), c = P(i, 1), d = P(i + 1, 1), na = [a[0], a[1], 0], nb = [b[0], b[1], 0]; t.push(...a, ...na, ...b, ...nb, ...c, ...na, ...c, ...na, ...b, ...nb, ...d, ...nb, 0, 0, 1, 0, 0, 1, ...c, 0, 0, 1, ...d, 0, 0, 1, 0, 0, 0, 0, 0, -1, ...b, 0, 0, -1, ...a, 0, 0, -1); }
      this.put(this.gT, t, 6);
      this.tCyl = gl.createTexture(); this.tKind = gl.createTexture();
    }
    put(g, arr, st) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, g.b); gl.bufferData(gl.ARRAY_BUFFER, arr instanceof Float32Array ? arr : new Float32Array(arr), gl.DYNAMIC_DRAW); g.n = arr.length / st; }

    /* Charge un job : cartes, trajectoires, perçages de chant. */
    load(job, build, keep) {
      const gl = this.gl, S = job.stock; this.job = job; this.build = build; const W = S.x1 - S.x0, H = S.y1 - S.y0;
      const max = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)), k = Math.min(max / Math.max(W, H), 16), tw = Math.max(16, Math.round(W * k)), th = Math.max(16, Math.round(H * k));
      if (!this.maps || this.maps.w !== tw || this.maps.h !== th) {
        if (this.maps) { this.maps.t.forEach(t => gl.deleteTexture(t)); this.maps.f.forEach(f => gl.deleteFramebuffer(f)); this.maps.d.forEach(d => gl.deleteRenderbuffer(d)); }
        this.maps = { w: tw, h: th, t: [], f: [], d: [] };
        for (let i = 0; i < 2; i++) {
          const t = gl.createTexture(), f = gl.createFramebuffer(), d = gl.createRenderbuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, tw, th);
          for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
          gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, tw, th); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
          this.maps.t.push(t); this.maps.f.push(f); this.maps.d.push(d);
        }
      }
      // Géométrie d'enlèvement : les mouvements du dessus puis ceux du dessous
      const big = build.moves.length > 4000, v = [[], []]; this.rng = [[], []];
      build.moves.forEach((m, i) => { for (let f = 0; f < 2; f++) this.rng[f].push(v[f].length / 4); if (m.k !== 'cyl') this.tris(v[m.face === 'bottom' ? 1 : 0], m, 1, big ? 14 : 48); });
      for (let f = 0; f < 2; f++) this.rng[f].push(v[f].length / 4);
      const n0 = v[0].length, all = new Float32Array(n0 + v[1].length); all.set(v[0]); all.set(v[1], n0); this.base1 = n0 / 4; this.put(this.gH, all, 4);
      const ln = []; build.moves.forEach(m => { if (m.k === 'area') { const p = m.poly; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; ln.push(p[i][0], p[i][1], m.b[2], m.op, q[0], q[1], m.b[2], m.op); } } else if (!m.lead) ln.push(...m.a, m.op, ...m.b, m.op); });
      this.put(this.gL, ln, 4);
      const l = Math.max(30, Math.min(W, H) * .16), ax = []; for (let i = 0; i < 3; i++) { const e = [S.x0 * 0, 0, 0]; e[i] = l * (i === 2 ? .8 : 1); ax.push(0, 0, 0, i, ...e, i); } this.axLen = l; this.put(this.gA, ax, 4);
      this.cyl = build.moves.map((m, i) => ({ m, i })).filter(c => c.m.k === 'cyl');
      const kd = new Uint8Array(1024 * Math.max(1, Math.ceil(job.ops.length / 1024))); job.ops.forEach((o, i) => kd[i] = Math.max(0, KINDS.indexOf(o.kind)));
      gl.bindTexture(gl.TEXTURE_2D, this.tKind); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1024, kd.length / 1024, 0, gl.RED, gl.UNSIGNED_BYTE, kd); this.nearest();
      this.done = 0; this.clear(); this.time = keep ? Math.min(this.time, build.total) : build.total; this.carve(); if (!keep) this.view('iso'); else this.draw();
    }
    nearest() { const gl = this.gl; for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST); }
    tris(o, m, f, N) {                                    // f = fraction exécutée du mouvement
      const id = m.op, z = m.a[2] + (m.b[2] - m.a[2]) * f;
      if (m.k === 'area') { const p = m.poly; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; o.push(m.b[0], m.b[1], z, id, p[i][0], p[i][1], z, id, q[0], q[1], z, id); } return; }
      const a = m.a, b = [a[0] + (m.b[0] - a[0]) * f, a[1] + (m.b[1] - a[1]) * f, z], r = m.r, dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      const R = r / Math.cos(Math.PI / N) * .5 + r * .5;
      for (let i = 0; i < N; i++) { const p = i * 2 * Math.PI / N, q = (i + 1) * 2 * Math.PI / N; o.push(b[0], b[1], z, id, b[0] + R * Math.cos(p), b[1] + R * Math.sin(p), z, id, b[0] + R * Math.cos(q), b[1] + R * Math.sin(q), z, id); }
      if (l > 1e-6) { const nx = -dy / l * r, ny = dx / l * r; o.push(a[0] + nx, a[1] + ny, a[2], id, a[0] - nx, a[1] - ny, a[2], id, b[0] + nx, b[1] + ny, z, id, b[0] + nx, b[1] + ny, z, id, a[0] - nx, a[1] - ny, a[2], id, b[0] - nx, b[1] - ny, z, id); }
    }
    clear() { const gl = this.gl; for (const f of this.maps.f) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clearColor(1, 1, 0, 0); gl.clearDepth(1); gl.disable(gl.SCISSOR_TEST); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); } gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
    index(t) { const M = this.build.moves; let a = 0, b = M.length; while (a < b) { const m = a + b >> 1; if (M[m].t1 <= t + 1e-9) a = m + 1; else b = m; } return a; }
    seek(t) { this.time = Math.max(0, Math.min(this.build.total, t)); this.carve(); this.draw(); }
    carve() {
      const gl = this.gl, S = this.job.stock, M = this.build.moves, n = this.index(this.time);
      if (n < this.done || this.partial !== undefined && this.partial > this.time) { this.clear(); this.done = 0; }
      gl.useProgram(this.pH.p); gl.uniform4f(this.pH.u.uS, S.x0, S.y0, S.x1 - S.x0, S.y1 - S.y0); gl.uniform1f(this.pH.u.uT, S.t); gl.viewport(0, 0, this.maps.w, this.maps.h); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      const cur = M[n], part = [[], []]; let tip = null; this.partial = undefined;
      if (cur && this.time > cur.t0) { const f = (this.time - cur.t0) / cur.dur; this.partial = this.time; if (cur.k !== 'cyl') this.tris(part[cur.face === 'bottom' ? 1 : 0], cur, f, 32); tip = { m: cur, f }; }
      this.tip = tip;
      for (let f = 0; f < 2; f++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.maps.f[f]); gl.uniform1f(this.pH.u.uF, f);
        const a = this.rng[f][this.done], b = this.rng[f][n]; if (b > a) { gl.bindVertexArray(this.gH.v); gl.drawArrays(gl.TRIANGLES, a + (f ? this.base1 : 0), b - a); }
        if (part[f].length) { this.put(this.gP, part[f], 4); gl.bindVertexArray(this.gP.v); gl.drawArrays(gl.TRIANGLES, 0, this.gP.n); }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.done = n;
      const c = this.cyl.filter(c => c.i < n || c.i === n && tip), d = new Float32Array(Math.max(1, c.length) * 12);
      c.forEach((q, i) => { const m = q.m, L = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]) * (q.i === n ? tip.f : 1), e = 1; d.set([m.a[0] - m.u[0] * e, m.a[1] - m.u[1] * e, m.a[2] - m.u[2] * e, m.r, ...m.u, L + e, m.op, 0, 0, 0], i * 12); });
      this.nCyl = c.length; gl.bindTexture(gl.TEXTURE_2D, this.tCyl); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 3, Math.max(1, c.length), 0, gl.RGBA, gl.FLOAT, d); this.nearest();
    }
    box() { return this.rawView || !this.job.fin ? this.job.stock : this.job.fin; }
    view(k) {
      const S = this.box(), c = this.cam; c.c = [(S.x0 + S.x1) / 2, (S.y0 + S.y1) / 2, S.t / 2];
      const V = { iso: [-.5, .82], dessus: [0, 1.5707], dessous: [0, -1.5707], avant: [0, .12], droite: [Math.PI / 2, .12] }[k] || [-.5, .82]; c.yaw = V[0]; c.pitch = V[1]; this.fit(); this.draw();
    }
    fit() {                                               // recule jusqu'à ce que les 8 coins tiennent dans la vue
      const S = this.box(), c = this.cam, asp = (this.cv.clientWidth || 1) / (this.cv.clientHeight || 1), f = Math.tan(.3), cp = Math.cos(c.pitch), dir = [Math.sin(c.yaw) * cp, -Math.cos(c.yaw) * cp, Math.sin(c.pitch)];
      const r = [Math.cos(c.yaw), Math.sin(c.yaw), 0], u = [-Math.sin(c.yaw) * Math.sin(c.pitch), Math.cos(c.yaw) * Math.sin(c.pitch), cp]; let d = 10;
      for (const x of [S.x0, S.x1]) for (const y of [S.y0, S.y1]) for (const z of [0, S.t]) { const p = [x - c.c[0], y - c.c[1], z - c.c[2]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; d = Math.max(d, dt(p, dir) + 1.14 * Math.abs(dt(p, r)) / (f * asp), dt(p, dir) + 1.32 * Math.abs(dt(p, u)) / f); }
      c.dist = d;
    }
    matrices() {
      const c = this.cam, cp = Math.cos(c.pitch), e = [c.c[0] + c.dist * Math.sin(c.yaw) * cp, c.c[1] - c.dist * Math.cos(c.yaw) * cp, c.c[2] + c.dist * Math.sin(c.pitch)], up = [-Math.sin(c.yaw) * Math.sin(c.pitch), Math.cos(c.yaw) * Math.sin(c.pitch), cp];
      const S = this.job.stock, sz = Math.hypot(S.x1 - S.x0, S.y1 - S.y0, S.t), L = M4.look(e, c.c, up), P = M4.persp(.6, this.cv.width / this.cv.height, Math.max(c.dist * .04, c.dist - sz * 1.15), c.dist + sz * 1.3); const VP = M4.mul(P, L.m); return { VP, IV: M4.inv(VP), e, L };
    }
    project(p) { const m = this.last.VP, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return [((m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w * .5 + .5) * this.cv.clientWidth, (.5 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w * .5) * this.cv.clientHeight]; }
    draw() { if (this.raf || !this.job) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
    render(pick) {
      const gl = this.gl, cv = this.cv, dpr = Math.min(devicePixelRatio || 1, 2) * (this.moving && !pick ? .75 : 1), w = Math.max(2, Math.round(cv.clientWidth * dpr)), h = Math.max(2, Math.round(cv.clientHeight * dpr));
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const m = this.last = this.matrices(), S = this.job.stock, B = this.box(), C = this.colors, U = this.pR.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.pR.p); [this.maps.t[0], this.maps.t[1], this.tCyl, this.tKind].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(U.uTop, 0); gl.uniform1i(U.uBot, 1); gl.uniform1i(U.uCyl, 2); gl.uniform1i(U.uKind, 3); gl.uniform1i(U.uN, this.nCyl); gl.uniform1i(U.uSteps, this.moving ? 120 : this.quality);
      gl.uniformMatrix4fv(U.uVP, false, m.VP); gl.uniformMatrix4fv(U.uIV, false, m.IV); gl.uniform3fv(U.uEye, m.e); gl.uniform2f(U.uR, w, h); gl.uniform4f(U.uS, S.x0, S.y0, S.x1 - S.x0, S.y1 - S.y0); gl.uniform1f(U.uT, S.t); gl.uniform4f(U.uClip, B.x0, B.y0, B.x1, B.y1);
      gl.uniform1f(U.uPick, pick ? 1 : 0); gl.uniform1f(U.uSel, this.sel); gl.uniform1f(U.uTint, this.tint); gl.uniform3fv(U.uWood, C.wood); gl.uniform3fv(U.uCore, C.core); gl.uniform3fv(U.uAcc, C.acc); gl.uniform3fv(U.uKinds, C.kinds.flat());
      gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLES, 0, 3); if (pick) return;
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(this.pL.p); gl.uniformMatrix4fv(this.pL.u.uVP, false, m.VP); gl.uniform3fv(this.pL.u.uE, m.e);
      if (this.paths && this.gL.n) { gl.uniform1f(this.pL.u.uB, .2); gl.uniform1f(this.pL.u.uSel, this.sel); gl.uniform1f(this.pL.u.uAl, .75); gl.uniform3fv(this.pL.u.uC, C.line); gl.uniform3fv(this.pL.u.uC2, C.acc); gl.bindVertexArray(this.gL.v); gl.drawArrays(gl.LINES, 0, this.gL.n); gl.uniform1f(this.pL.u.uAl, .16); gl.depthMask(false); gl.depthFunc(gl.GREATER); gl.drawArrays(gl.LINES, 0, this.gL.n); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); }
      gl.disable(gl.DEPTH_TEST); gl.uniform1f(this.pL.u.uB, 0); gl.uniform1f(this.pL.u.uSel, -1); gl.uniform1f(this.pL.u.uAl, 1); gl.bindVertexArray(this.gA.v); [[.85, .12, .1], [.05, .55, .2], [.05, .3, .9]].forEach((c, i) => { gl.uniform3fv(this.pL.u.uC, c); gl.drawArrays(gl.LINES, i * 2, 2); });
      if (this.tip) {
        const t = this.tip, q = t.m, p = q.a.map((v, i) => v + (q.b[i] - v) * t.f), W = q.k === 'cyl' ? q.u.map(v => -v) : [0, 0, q.face === 'bottom' ? -1 : 1], A = Math.abs(W[2]) > .9 ? [1, 0, 0] : [0, 0, 1], V = [W[1] * A[2] - W[2] * A[1], W[2] * A[0] - W[0] * A[2], W[0] * A[1] - W[1] * A[0]], l = Math.hypot(...V), Q = V.map(v => v / l), R = [Q[1] * W[2] - Q[2] * W[1], Q[2] * W[0] - Q[0] * W[2], Q[0] * W[1] - Q[1] * W[0]];
        gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW); gl.disable(gl.CULL_FACE); gl.useProgram(this.pT.p); gl.uniformMatrix4fv(this.pT.u.uVP, false, m.VP); gl.uniform3fv(this.pT.u.uP, p); gl.uniform3fv(this.pT.u.uU, R); gl.uniform3fv(this.pT.u.uV, Q); gl.uniform3fv(this.pT.u.uW, W); gl.uniform2f(this.pT.u.uD, q.r, Math.max(45, S.t * 2 + 20)); gl.uniform3fv(this.pT.u.uC, C.tool); gl.bindVertexArray(this.gT.v); gl.drawArrays(gl.TRIANGLES, 0, this.gT.n);
      }
      gl.bindVertexArray(null); this.onChange(this);
    }
    pick(x, y) {
      const gl = this.gl; this.moving = false; this.render(true); const r = this.cv.getBoundingClientRect(), k = this.cv.width / r.width, px = new Uint8Array(4); gl.readPixels(Math.round((x - r.left) * k), Math.round(this.cv.height - (y - r.top) * k), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); this.render(); return px[2] ? px[0] + px[1] * 256 - 1 : -1;
    }
    controls() {
      const cv = this.cv, P = new Map(); let mv = 0, idle; const c = this.cam;
      const busy = () => { this.moving = true; clearTimeout(idle); idle = setTimeout(() => { this.moving = false; this.draw(); }, 180); };
      const pan = (dx, dy) => { const L = this.last.L, k = c.dist * .619 / cv.clientHeight; for (let i = 0; i < 3; i++) c.c[i] += (-L.r[i] * dx + L.u[i] * dy) * k; };
      const zoom = f => { c.dist = Math.max(15, Math.min(4e4, c.dist * f)); };
      cv.addEventListener('contextmenu', e => e.preventDefault());
      cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); mv = 0; });
      cv.addEventListener('pointermove', e => {
        const o = P.get(e.pointerId); if (!o || !this.job) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; mv += Math.abs(dx) + Math.abs(dy);
        if (P.size === 2) { const q = [...P.entries()].find(z => z[0] !== e.pointerId)[1], a = Math.hypot(o[0] - q[0], o[1] - q[1]), b = Math.hypot(e.clientX - q[0], e.clientY - q[1]); if (b > 5) zoom(a / b); pan(dx / 2, dy / 2); }
        else if (e.buttons & 6 || e.shiftKey) pan(dx, dy); else { c.yaw -= dx * .006; c.pitch = Math.max(-1.5707, Math.min(1.5707, c.pitch + dy * .006)); }
        P.set(e.pointerId, [e.clientX, e.clientY]); busy(); this.draw();
      });
      const end = e => { if (P.delete(e.pointerId) && mv < 5 && e.type === 'pointerup' && e.button === 0 && this.job && this.onPick) this.onPick(this.pick(e.clientX, e.clientY)); }; cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      cv.addEventListener('wheel', e => { e.preventDefault(); if (!this.job) return; zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 30 : 1))) * .0025)); busy(); this.draw(); }, { passive: false });
      cv.addEventListener('keydown', e => { const k = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, .1], ArrowDown: [0, -.1] }[e.key]; if (k) { c.yaw += k[0]; c.pitch = Math.max(-1.5707, Math.min(1.5707, c.pitch + k[1])); } else if (e.key === '+') zoom(.85); else if (e.key === '-') zoom(1.18); else return; e.preventDefault(); this.draw(); });
    }
  };
})();
