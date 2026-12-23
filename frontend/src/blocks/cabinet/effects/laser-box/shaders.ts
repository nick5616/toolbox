/** The room and glass box, the beams in its haze, the hardware, and the glow. */

export const ROOM_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes; uniform vec3 uBox; uniform float uLevel, uSeed;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031+uSeed*.01);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
void main(){
  vec2 px=vec2(uv.x,1.-uv.y)*uRes;
  vec2 p=(px-uBox.xy)/uBox.z;              // box units, 1.72 x 1
  vec2 c=p-vec2(.86,.5);
  // the room: oxblood lacquer falling to black
  vec3 col=vec3(.030,.008,.010)*exp(-dot(c,c)*.8)+vec3(.006,.002,.003);
  col+=vec3(.008,.003,.003)*ns(px*vec2(.012,.4))*exp(-dot(c,c)*.5);
  // a shadow and a red pool under the box
  float under=exp(-pow((p.y-1.09)/.07,2.))*smoothstep(1.3,.6,abs(c.x));
  col+=vec3(.06,.008,.01)*under*(.4+uLevel);
  bool inside=p.x>0.&&p.x<1.72&&p.y>0.&&p.y<1.;
  if(inside){
    // the far wall sits back from the glass: a tunnel of four faces
    float d=.085;
    vec2 q=abs(c)-vec2(.86-d*1.5,.5-d);
    float face=max(q.x/(d*1.5),q.y/d);
    if(face<0.){
      col=vec3(.009,.004,.006);
      vec2 g=abs(fract(p*12.5)-.5);
      col+=vec3(.010,.004,.005)*smoothstep(.47,.5,max(g.x,g.y))*(1.-.6*length(c));
    } else {
      bool side=q.x/(d*1.5)>q.y/d;
      float lit=side?.55:(c.y>0.?1.:.35);
      col=vec3(.022,.009,.012)*lit*(1.-face*.35);
      col+=vec3(.012,.004,.005)*lit*ns(vec2(side?p.y*60.:p.x*60.,face*3.));
    }
    // the seams of the tunnel
    vec2 a=abs(c);
    float ray=abs((a.x-.86)*d-(a.y-.5)*d*1.5)/(d*1.8);
    col+=vec3(.05,.022,.026)*smoothstep(.004,.0,ray)*step(0.,face);
    col+=vec3(.045,.02,.024)*smoothstep(.04,.0,abs(face));
  }
  o=vec4(col,1.);
}`;

export const BEAM_VS = `#version 300 es
layout(location=0) in vec4 aSeg;   // x0 y0 x1 y1 in box units
layout(location=1) in vec3 aInfo;  // travelled, beam, strength
uniform vec2 uRes; uniform vec3 uBox; uniform float uWide;
out vec2 vP; out float vAlong; flat out float vLen, vBeam, vG, vD;
void main(){
  vec2 a=uBox.xy+aSeg.xy*uBox.z, b=uBox.xy+aSeg.zw*uBox.z;
  vec2 d=b-a; float len=max(length(d),1e-3); d/=len; vec2 n=vec2(-d.y,d.x);
  int v=gl_VertexID;
  float end=float(v&1), side=float((v>>1)&1)*2.-1.;
  float along=end*(len+2.*uWide)-uWide;
  vec2 px=a+d*along+n*side*uWide;
  vP=vec2(along,side*uWide); vAlong=along/uBox.z; vLen=len; vD=aInfo.x; vBeam=aInfo.y; vG=aInfo.z;
  gl_Position=vec4(px.x/uRes.x*2.-1.,1.-px.y/uRes.y*2.,0,1);
}`;

export const BEAM_FS = `#version 300 es
precision highp float;
in vec2 vP; in float vAlong; flat in float vLen, vBeam, vG, vD;
out vec4 o;
uniform sampler2D uEnv; uniform float uPerUnit, uSpan, uTime, uK; uniform vec3 uZap;
const vec3 COL[4]=vec3[4](vec3(1.,.80,.76),vec3(1.,.045,.11),vec3(.04,1.,.36),vec3(.09,.26,1.));
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
void main(){
  float dist=length(vec2(max(0.,max(-vP.x,vP.x-vLen)),vP.y))/uK;
  float travelled=vD+clamp(vAlong,0.,vLen);
  // the light here is the sound that has got this far
  float sec=travelled*uPerUnit;
  vec4 e=texture(uEnv,vec2(sec/uSpan,.5));
  int beam=int(vBeam+.5);
  float lv=beam==0?e.r:beam==1?e.g:beam==2?e.b:e.a;
  float light=pow(clamp(lv*1.25,0.,1.),2.2);
  float zap=0.;
  for(int i=0;i<3;i++){float z=uZap[i]; if(z>=0.){float dz=travelled-z; zap+=exp(-dz*dz*900.)+.35*exp(-max(0.,-dz)*14.)*step(dz,0.);}}
  float g=.25+.75*vG;
  float core=exp(-dist*dist*.9);
  float halo=exp(-dist*.34);
  float haze=ns(vec2(travelled*9.-uTime*.6,dist*.12+vBeam*7.))*.7+ns(vec2(travelled*31.+uTime*.9,vBeam*3.))*.3;
  vec3 c=COL[beam];
  vec3 col=c*core*(.20+light*1.7+zap*2.)*g;
  col+=vec3(1.)*exp(-dist*dist*3.)*(light*light*.9+zap*1.5)*g;
  col+=c*halo*(.012+light*.26+zap*.5)*g*(.35+1.3*haze);
  col+=c*exp(-dist*.075)*(light*.045+zap*.08)*g*haze;
  o=vec4(col,1.);
}`;

export const FLARE_VS = `#version 300 es
layout(location=0) in vec4 a; // centre in box units, size in px, beam
layout(location=1) in float aLight;
uniform vec2 uRes; uniform vec3 uBox;
out vec2 vQ; flat out float vBeam, vLight;
void main(){
  vec2 q=vec2(float(gl_VertexID&1),float((gl_VertexID>>1)&1))*2.-1.;
  vec2 px=uBox.xy+a.xy*uBox.z+q*a.z;
  vQ=q; vBeam=a.w; vLight=aLight;
  gl_Position=vec4(px.x/uRes.x*2.-1.,1.-px.y/uRes.y*2.,0,1);
}`;

export const FLARE_FS = `#version 300 es
precision highp float;
in vec2 vQ; flat in float vBeam, vLight; out vec4 o;
const vec3 COL[4]=vec3[4](vec3(1.,.80,.76),vec3(1.,.045,.11),vec3(.04,1.,.36),vec3(.09,.26,1.));
void main(){
  float r=length(vQ);
  if(r>1.) discard;
  vec3 c=COL[int(vBeam+.5)];
  float star=exp(-abs(vQ.x)*14.)*exp(-abs(vQ.y)*2.6)+exp(-abs(vQ.y)*14.)*exp(-abs(vQ.x)*2.6);
  vec3 col=c*(exp(-r*r*9.)*1.3+exp(-r*3.5)*.25+star*.35)*vLight+vec3(1.)*exp(-r*r*60.)*vLight*1.2;
  o=vec4(col*(1.-r*r),1.);
}`;

/** Mirrors, prism, emitter and the glass in front, drawn as distance fields. */
export const HARD_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes; uniform vec3 uBox;
uniform vec4 uMirror[3];   // x y angle lit
uniform vec4 uPrism;       // x y light lit
uniform vec4 uGun;         // y angle light lit
uniform float uHalf, uPrismR, uMuzzle;
float seg(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.,1.));}
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec2 rot(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x+s*p.y,-s*p.x+c*p.y);}
void main(){
  vec2 px=vec2(uv.x,1.-uv.y)*uRes;
  vec2 p=(px-uBox.xy)/uBox.z;
  float a=1./uBox.z; // a pixel, in box units
  vec4 col=vec4(0);
  #define OVER(c,al) {float A=clamp(al,0.,1.); col.rgb=col.rgb*(1.-A)+(c)*A; col.a=col.a*(1.-A)+A;}
  // ---- mirrors: a silvered bar on a brass pivot, with its handle ----
  for(int i=0;i<3;i++){
    vec4 m=uMirror[i];
    vec2 q=rot(p-m.xy,m.z);
    float shadow=box(rot(p-m.xy-vec2(.012,.018),m.z),vec2(uHalf,.012),.006);
    OVER(vec3(0),.55*smoothstep(.02,-.004,shadow));
    float d=box(q,vec2(uHalf,.013),.004);
    float t=clamp(q.y/.013*.5+.5,0.,1.);
    vec3 silver=mix(vec3(.92,.94,.97),vec3(.16,.15,.17),smoothstep(.05,.75,t));
    silver+=vec3(.5,.45,.5)*smoothstep(.12,.0,abs(t-.86));
    silver*=.72+.28*sin(q.x*31.+m.z*4.+1.);
    silver+=m.w*vec3(.2,.08,.08);
    OVER(silver,smoothstep(a,-a,d));
    float hub=length(q)-.017;
    OVER(mix(vec3(.75,.56,.30),vec3(.18,.11,.05),clamp((q.y+q.x)*30.+.5,0.,1.)),smoothstep(a,-a,hub));
    OVER(vec3(.05),smoothstep(a,-a,length(q)-.005));
    float k=length(q-vec2(uHalf+.034,0.));
    OVER(vec3(.55,.5,.52),smoothstep(a,-a,max(abs(q.y)-.0025,abs(q.x-uHalf-.012)-.012)));
    OVER(mix(vec3(1.,.14,.19),vec3(.3,.01,.03),clamp(k/.019,0.,1.)),smoothstep(a,-a,k-.018));
    OVER(vec3(1.,.82,.8),smoothstep(a*2.,0.,length(q-vec2(uHalf+.029,-.005))-.0035));
    col.rgb+=vec3(.6,.05,.08)*exp(-max(0.,k-.018)*120.)*(.25+m.w);
    col.rgb+=vec3(.5,.5,.6)*exp(-max(0.,d)*160.)*m.w*.4;
  }
  // ---- the prism: a slab of glass with fire in its edges ----
  {
    vec2 q=p-uPrism.xy;
    float r=uPrismR;
    q.y=-q.y;
    float k=sqrt(3.);
    vec2 t=q; t.x=abs(t.x)-r; t.y=t.y+r/k;
    if(t.x+k*t.y>0.) t=vec2(t.x-k*t.y,-k*t.x-t.y)/2.;
    t.x-=clamp(t.x,-2.*r,0.);
    float d=-length(t)*sign(t.y);
    float inside=smoothstep(a,-a,d);
    float facet=atan(q.y,q.x);
    vec3 glass=vec3(.20,.24,.34)+vec3(.20,.22,.30)*smoothstep(-.3,1.,sin(facet*1.5+1.4))+vec3(.25,.1,.12)*smoothstep(.2,1.,sin(facet*1.5-1.2));
    glass+=uPrism.z*vec3(.5,.5,.55)*exp(-length(q)*26.);
    OVER(glass,inside*(.30+.18*smoothstep(-.03,0.,d)));
    vec3 rim=.62+.38*cos(vec3(0.,2.1,4.2)+facet*2.+q.x*40.);
    col.rgb+=rim*smoothstep(a*2.2,0.,abs(d))*(.7+uPrism.w*.6);
    col.a=max(col.a,smoothstep(a*2.2,0.,abs(d)));
    col.rgb+=vec3(.5)*smoothstep(a*1.5,0.,abs(d+.018))*.35;
    col.rgb+=rim*exp(-max(0.,d)*70.)*(uPrism.z*.35+uPrism.w*.25)*step(0.,d);
  }
  // ---- the emitter: turned steel with a red collar ----
  {
    vec2 origin=vec2(uMuzzle,uGun.x);
    vec2 q=rot(p-origin,uGun.y)+vec2(.062,0.);
    float body=box(q,vec2(.062,.038),.009);
    float nose=box(q-vec2(.068,0.),vec2(.014,.019),.003);
    float d=min(body,nose);
    OVER(vec3(0),.55*smoothstep(.025,-.005,box(rot(p-origin-vec2(.014,.022),uGun.y)+vec2(.062,0.),vec2(.064,.04),.012)));
    float t=clamp(q.y/(nose<body?.019:.038),-1.,1.);
    float spec=pow(max(0.,1.-abs(t+.45)*1.3),5.);
    vec3 steel=vec3(.11,.09,.10)+vec3(.30,.27,.28)*(1.-t*t)*(1.-.4*step(0.,t))+vec3(.85,.8,.82)*spec;
    steel*=.9+.1*sin(q.x*900.);
    float collar=smoothstep(a,-a,abs(q.x-.034)-.008);
    steel=mix(steel,vec3(.85,.05,.11)*(.45+.55*(1.-t*t))+vec3(.6)*spec,collar);
    float rings=smoothstep(a*1.5,0.,abs(abs(q.x+.02)-.012)-.0012);
    steel*=1.-.5*rings;
    OVER(steel,smoothstep(a,-a,d));
    vec2 l=q-vec2(.083,0.);
    col.rgb+=vec3(1.,.55,.55)*exp(-dot(l,l)*9000.)*(.5+uGun.z*1.4);
    col.rgb+=vec3(1.,.2,.25)*exp(-length(l)*55.)*uGun.z*.6;
    col.rgb+=vec3(.5,.2,.22)*exp(-max(0.,d)*130.)*uGun.w*.5;
    col.a=max(col.a,exp(-dot(l,l)*9000.));
  }
  // ---- the glass in front: chrome edges, brass corners, two soft reflections ----
  {
    vec2 c=p-vec2(.86,.5);
    float d=box(c,vec2(.86,.5),.012);
    float edge=abs(d);
    vec3 chrome=mix(vec3(.62,.46,.48),vec3(.12,.07,.08),.5+.5*sin((p.x*2.1+p.y*3.7)*2.));
    OVER(chrome,smoothstep(a*2.4,a*.6,edge));
    col.rgb+=vec3(.20,.08,.10)*exp(-edge*90.)*.35*step(d,0.);
    float streak=smoothstep(.09,.0,abs(p.x+p.y*.55-.52))*.6+smoothstep(.025,.0,abs(p.x+p.y*.55-.68))+smoothstep(.06,0.,abs(p.x+p.y*.55-1.93))*.5;
    float in_=step(d,0.);
    col.rgb+=vec3(.022,.018,.022)*streak*in_*(1.-p.y*.6);
    vec2 corner=abs(c)-vec2(.86,.5);
    float screw=length(corner)-.021;
    OVER(mix(vec3(.85,.66,.40),vec3(.22,.13,.07),clamp((corner.x*sign(c.x)+corner.y*sign(c.y))*26.+.55,0.,1.)),smoothstep(a,-a,screw));
    OVER(vec3(.10,.05,.03),smoothstep(a,-a,max(screw+.012,abs(corner.x*sign(c.x)-corner.y*sign(c.y))-.003)));
  }
  o=col;
}`;

export const BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uPx;
void main(){
  vec3 c=vec3(0);
  for(int x=-1;x<=1;x+=2)for(int y=-1;y<=1;y+=2)c+=min(texture(uTex,uv+vec2(x,y)*uPx).rgb,vec3(6.));
  o=vec4(max(c*.25-.07,0.),1);
}`;

export const BLUR_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uStep;
void main(){
  vec3 c=texture(uTex,uv).rgb*.227;
  c+=(texture(uTex,uv+uStep*1.385).rgb+texture(uTex,uv-uStep*1.385).rgb)*.316;
  c+=(texture(uTex,uv+uStep*3.231).rgb+texture(uTex,uv-uStep*3.231).rgb)*.070;
  o=vec4(c,1);
}`;

export const FINISH_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uTex, uBloomA, uBloomB; uniform float uGrain;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){
  vec3 c=texture(uTex,uv).rgb+texture(uBloomA,uv).rgb*.55+texture(uBloomB,uv).rgb*.75;
  // filmic: colours stay colours, only the very hot goes white
  vec3 t=c/(1.+c*.55);
  float l=max(c.r,max(c.g,c.b));
  t=mix(t,vec3(1.),smoothstep(2.0,5.,l)*.7);
  t=pow(t,vec3(1./2.0));
  vec2 d=uv-.5;
  t*=1.-.5*smoothstep(.35,.8,length(d));
  t+=(h(gl_FragCoord.xy+uGrain)-.5)*.022;
  o=vec4(t,1);
}`;
