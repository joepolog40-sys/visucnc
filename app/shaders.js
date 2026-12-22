/* VisuCNC — programmes graphiques (GLSL) de la vue 3D.
   H : cartes de hauteur, M : matière, L : lignes et aplats, T : outil et cylindres. */
(function () {
  'use strict';
  const VS_H = `#version 300 es
  in vec4 a; uniform vec4 uS; uniform float uT, uF; flat out float vId; out float vZ;
  void main(){ float h=clamp(a.z/uT,0.,1.); if(uF>.5) h=1.-h; vZ=h; vId=a.w; gl_Position=vec4((a.x-uS.x)/uS.z*2.-1.,(a.y-uS.y)/uS.w*2.-1.,h*1.98-.99,1.); }`;
  const FS_H = `#version 300 es
  precision highp float; flat in float vId; in float vZ; out vec4 o;
  void main(){ float v=floor(vZ*65535.+.5), i=vId+1.; o=vec4(floor(v/256.),mod(v,256.),floor(i/256.),mod(i,256.))/255.; }`;
  // Matière : a = x,y,z,usinage ; n = normale, w = 0 face du panneau, 1 fond, 1.2 trait incliné, 2 paroi, 2.1 paroi courbe, 3 perçage de chant
  // Avec SONDE, écrit le plan, la position et l'usinage de chaque pixel au lieu de la couleur
  const VS_M = `#version 300 es
  in vec4 a; in vec4 n; uniform mat4 uVP; out vec3 vP; flat out vec4 vN; flat out float vId; flat out float vD;
  void main(){ vP=a.xyz; vN=n; vId=a.w; vD=dot(n.xyz,a.xyz); gl_Position=uVP*vec4(a.xyz,1.); }`;
  const FS_M = `#version 300 es
  precision highp float; precision highp int; precision highp sampler2D;
  in vec3 vP; flat in vec4 vN; flat in float vId; flat in float vD;
#ifdef SONDE
  layout(location=0) out vec4 o; layout(location=1) out vec4 o2; layout(location=2) out vec4 o3;
#else
  out vec4 o;
#endif
  uniform sampler2D uTop,uBot,uKind; uniform vec4 uS,uClip; uniform float uT,uSel,uTint,uPx; uniform mat3 uR; uniform vec3 uWood,uCore,uAcc;
  float rd(sampler2D s,vec2 p){ ivec2 z=textureSize(s,0); vec4 t=texelFetch(s,clamp(ivec2((p-uS.xy)/uS.zw*vec2(z)),ivec2(0),z-1),0)*255.; return (floor(t.x+.5)*256.+floor(t.y+.5))/65535.; }
  float top(vec2 p){ float h=rd(uTop,p); return h>.99999?uT+1.:h*uT; }
  float bot(vec2 p){ float h=rd(uBot,p); return h>.99999?-1.:(1.-h)*uT; }
  bool out2(vec2 p,float m){ return p.x<uClip.x-m||p.y<uClip.y-m||p.x>uClip.z+m||p.y>uClip.w+m; }
  uniform int uN; uniform vec4 uK[NCUT*3];
  bool cut(vec3 p){ for(int i=0;i<uN;i++){ vec4 a=uK[i*3],b=uK[i*3+1],c=uK[i*3+2]; vec2 v=p.xy-a.xy; float s=dot(v,a.zw),g=uT-p.z; if(s<b.x*g||s>b.y+b.z*g) continue; float l=dot(v,vec2(-a.w,a.z)); if(l<0.||l>b.w) continue; if(p.z>c.x+c.y*(s-c.z)) return true; } return false; }
  bool full(vec2 p,float z){ return !(out2(p,0.))&&z<top(p)&&z>bot(p); }
  void main(){
    vec3 p=vP,N=vN.xyz; float k=vN.w,e=.0004*uT+.002; vec2 px=uS.zw/vec2(textureSize(uTop,0)); float d=max(max(px.x,px.y)*1.8,.06);
    if(out2(p.xy,.02)&&k<2.5) discard;
    if(k<.5){ if(!full(p.xy-N.xy*d*.6,clamp(p.z-N.z*e*2.,e,uT-e))||uN>0&&cut(p)) discard; }
    else if(k>1.1&&k<1.5){ vec3 q=p-N*.03; if(q.z<0.||p.z>uT||!full(q.xy,q.z)||cut(q)) discard; }
    else if(k<1.5){ if(p.z<=e&&N.z>0.||p.z>=uT-e&&N.z<0.) discard; if(N.z>0.?(top(p.xy)<p.z-e*3.||bot(p.xy)>p.z):(bot(p.xy)>p.z+e*3.||top(p.xy)<p.z)) discard; if(uN>0&&cut(p-N*.03)) discard; }
    else if(k<2.5){ if(p.z<0.||p.z>uT||!full(p.xy-N.xy*d,p.z)||uN>0&&cut(p-N*.03)) discard; }
#ifdef SONDE
    o=vec4(N,vD); o2=vec4(p,k); o3=vec4(vId,1.,0.,0.); return;
#endif
    vec3 c; bool face=k<.5&&abs(N.z)>.5;
    if(k<.5){ float g=sin(p.y*.55+sin(p.x*.011+p.y*.03)*3.)*.5+sin(p.y*1.9+sin(p.x*.02)*2.)*.25; c=face?uWood*(1.+.028*g):uCore; }
    else { c=uCore; vec3 kc=texelFetch(uKind,ivec2(int(mod(vId,1024.)),int(vId/1024.)),0).rgb; c=mix(c,kc,uTint*(k>1.5&&k<2.5?.5:.72)); if(abs(vId-uSel)<.5) c=mix(c,uAcc,.8); }
    vec3 W=uR*N; float li=abs(N.z)>.5?mix(.62,.93,W.z*.5+.5):.6+.28*max(0.,dot(W.xy,normalize(vec2(-.5,-.8))));
    if(k>.5&&k<1.1&&N.z>0.){ float r=max((uT-p.z)*.45,.6); float q=clamp((top(p.xy+vec2(r,0))-p.z)/r,0.,1.)+clamp((top(p.xy-vec2(r,0))-p.z)/r,0.,1.)+clamp((top(p.xy+vec2(0,r))-p.z)/r,0.,1.)+clamp((top(p.xy-vec2(0,r))-p.z)/r,0.,1.); li*=1.-.09*q; }
    if(k>1.1&&k<2.5) li*=.95-.2*clamp((uT-p.z)/uT,0.,1.);
    if(k>2.5){ li=1.; c=abs(vId-uSel)<.5?uAcc*.55:mix(vec3(.10,.075,.055),c*.45,uTint*.6); }
    if(face){ float z=N.z>0.?uT-e*2.:e*2.; vec2 u=vec2(uPx,0.); if(!full(p.xy+u,z)||!full(p.xy-u,z)||!full(p.xy+u.yx,z)||!full(p.xy-u.yx,z)||uN>0&&(cut(vec3(p.xy+u,p.z))||cut(vec3(p.xy-u,p.z))||cut(vec3(p.xy+u.yx,p.z))||cut(vec3(p.xy-u.yx,p.z)))) li*=.55; }
    o=vec4(c*li,1.); }`;
  const VS_L = `#version 300 es
  in vec3 a; in float k; uniform mat4 uVP; uniform float uB; uniform vec3 uE; flat out float vK;
  void main(){ gl_Position=uVP*vec4(a+normalize(uE-a)*uB,1.); vK=k; }`;
  const FS_L = `#version 300 es
  precision highp float; flat in float vK; uniform vec3 uC,uC2; uniform float uSel,uAl; out vec4 o;
  void main(){ bool s=uSel>=0.&&abs(vK-uSel)<.5; o=vec4(s?uC2:uC,s?1.:uAl); }`;
  const VS_T = `#version 300 es
  in vec3 a; in vec3 n; uniform mat4 uVP; uniform mat3 uR; uniform vec3 uP,uU,uV,uW; uniform vec2 uD; out vec3 vN;
  void main(){ vec3 p=uP+(uU*a.x+uV*a.y)*uD.x+uW*a.z*uD.y; vN=uR*(uU*n.x+uV*n.y+uW*n.z); gl_Position=uVP*vec4(p,1.); }`;
  const FS_T = `#version 300 es
  precision highp float; in vec3 vN; uniform vec3 uC; uniform float uA; out vec4 o; void main(){ float d=.55+.45*max(0.,dot(normalize(vN),normalize(vec3(-.4,-.5,.8)))); o=vec4(uC*d,uA); }`;
  CNC.shaders = { VS_H, FS_H, VS_M, FS_M, VS_L, FS_L, VS_T, FS_T };
})();
