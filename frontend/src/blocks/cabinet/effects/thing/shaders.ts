/**
 * One material program for everything in the well (what it is comes in
 * uniform uMat), the same vertex shader for the lamp's shadow pass, and the
 * film-like finish: bloom off the wet highlights, grain, a little fringing.
 */

export const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec3 aRest;
layout(location=3) in vec4 aData;
layout(location=4) in mat4 aInst;
uniform mat4 uVP, uModel;
uniform vec4 uBody;      // offset xyz, scale: breathing and lunging
uniform vec3 uMaw;       // centre xy, opening
uniform float uCreature; // 0 for the well itself
out vec3 vW, vN, vRest, vObj;
out vec4 vData;
void main(){
  vec3 p=aPos, n=aNrm;
  float k=1.+uMaw.z*.46*aData.x;
  p.xy=uMaw.xy+(p.xy-uMaw.xy)*k;
  p.z+=uMaw.z*.05*aData.x;
  mat4 m=uModel*aInst;
  vec4 w=m*vec4(p,1.);
  n=mat3(m)*n;
  if(uCreature>.5) w.xyz=w.xyz*uBody.w+uBody.xyz;
  vW=w.xyz; vN=normalize(n); vRest=aRest; vData=aData; vObj=aPos;
  gl_Position=uVP*w;
}`;

export const DEPTH_FS = `#version 300 es
precision highp float;
void main(){}`;

export const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
precision highp sampler2DShadow;
in vec3 vW, vN, vRest, vObj;
in vec4 vData;
layout(location=0) out vec4 o;
uniform int uMat;
uniform sampler3D uNoise, uCells;
uniform sampler2DShadow uShadow;
uniform mat4 uLightVP;
uniform vec3 uEye, uLamp, uAim, uBodyAt;
uniform float uPower, uTime, uMouth, uPupil, uHit, uWet;
uniform vec3 uGaze;
const vec3 LAMP=vec3(1.,.80,.56);
const vec3 SKY=vec3(.20,.30,.36);

vec4 N(vec3 p){return texture(uNoise,p);}
vec4 C(vec3 p){return texture(uCells,p);}
vec3 grad(vec4 s){return s.gba*2.-1.;}
float h11(float x){return fract(sin(x*127.1)*43758.5453);}

float shadowAt(vec3 p, vec3 n){
  vec4 q=uLightVP*vec4(p+n*.014,1.);
  vec3 c=q.xyz/q.w*.5+.5;
  if(any(lessThan(c,vec3(0)))||any(greaterThan(c,vec3(1)))) return 1.;
  c.z-=.0016;
  float a=N(p*7.).r*6.283, s=0.;
  vec2 rot=vec2(cos(a),sin(a));
  for(int i=0;i<10;i++){
    float f=float(i);
    float r=sqrt((f+.5)/10.)*.0052, th=f*2.39996;
    vec2 d=vec2(cos(th),sin(th))*r;
    s+=texture(uShadow,vec3(c.xy+vec2(d.x*rot.x-d.y*rot.y,d.x*rot.y+d.y*rot.x),c.z));
  }
  return s/10.;
}

// the lamp as it falls on a point: colour times strength
vec3 lampAt(vec3 p, out vec3 L){
  vec3 d=uLamp-p; float dist=length(d); L=d/dist;
  float cone=dot(-L,normalize(uAim-uLamp));
  float spot=smoothstep(.76,.99,cone);
  spot=spot*spot*.95+.05;
  // glass is never even: faint rings in the pool of light
  spot*=1.-.06*sin(cone*190.)*smoothstep(.75,.9,cone);
  return LAMP*uPower*spot/(.35+dist*dist*.55);
}

float ggx(float nh, float r){float a=r*r;a*=a;float d=nh*nh*(a-1.)+1.;return a/(3.14159*d*d+1e-5);}

vec3 shade(vec3 p, vec3 n, vec3 alb, float rough, float wet, float sss, float ao, float sh, vec3 ng){
  vec3 V=normalize(uEye-p), L, E=lampAt(p,L);
  vec3 H=normalize(L+V);
  float nl=dot(n,L), nv=max(.02,dot(n,V)), nh=max(0.,dot(n,H)), vh=max(0.,dot(V,H));
  float F=.035+.965*pow(1.-vh,5.);
  // light that goes in and comes back out red, softening the edge of shadow
  vec3 wrap=vec3(.55,.24,.16)*sss;
  vec3 dif=clamp((vec3(nl)+wrap)/(1.+wrap),0.,1.);
  vec3 bleed=vec3(1.,.22,.12)*sss*pow(1.-clamp(abs(nl),0.,1.),3.)*.35;
  float shs=mix(sh,sqrt(sh),sss*.5);
  vec3 c=alb*E*(dif*mix(vec3(shs),vec3(sh),step(0.,nl))*(1.-F)+bleed*shs*ao);
  // two coats: the hide, and the slime on it
  float s=ggx(nh,rough)*.22+ggx(max(0.,dot(normalize(mix(n,ng,.45)),H)),.09+.05*(1.-wet))*.06*wet;
  c+=E*s*F*max(0.,nl)*sh*(1.+wet*1.6)*mix(.6,1.,ao);
  // the small cold circle of sky far above
  float up=clamp(n.z*.6+.4,0.,1.);
  c+=alb*SKY*up*.085*ao;
  vec3 R=reflect(-V,n);
  float fr=pow(1.-nv,4.);
  float disc=smoothstep(.80,.99,R.z);
  c+=SKY*(disc*(.08+fr*1.4)+fr*.10)*wet*ao*.6;
  c+=LAMP*uPower*.004*fr*wet*ao;
  return c;
}

vec3 bump(vec3 n, vec3 g, float k){return normalize(n-(g-n*dot(g,n))*k);}

struct Hide{vec3 alb; vec3 n; float rough; float wet; float sss; float ao;};

Hide hide(vec3 r, vec3 n, float raw, float ao){
  vec4 big=N(r*.55), mid=N(r*1.7+.31), fine=N(r*5.3+.7), pore=C(r*3.4), wart=C(r*1.25+.4);
  vec3 g=grad(mid)*.55+grad(fine)*.45;
  vec3 gp=grad(pore)*.5+grad(wart)*.75;
  Hide h;
  h.n=bump(n,g,.34);
  h.n=bump(h.n,gp,.42*(1.-raw*.6));
  float m=smoothstep(.34,.68,big.r+(mid.r-.5)*.5);
  vec3 a=mix(vec3(.040,.047,.043),vec3(.235,.215,.180),m);                  // drowned grey-green to old tallow
  a=mix(a,vec3(.085,.048,.062),smoothstep(.55,.75,N(r*1.1+.9).r));           // bruises
  a=mix(a,vec3(.30,.28,.23),smoothstep(.72,.92,wart.r)*.5);                 // pale nodules
  float v=1.-abs(N(r*2.4+grad(mid)*.05).r*2.-1.);
  float v2=1.-abs(N(r*5.2+.5).r*2.-1.);
  float vein=max(smoothstep(.93,1.,v),smoothstep(.95,1.,v2)*.7)*smoothstep(.42,.7,N(r*1.9+.6).r);
  a=mix(a,vec3(.060,.022,.052),vein*.6);
  a*=.62+.76*fine.r;
  a*=1.-.35*smoothstep(.45,.15,pore.r);
  vec3 meat=mix(vec3(.038,.009,.020),vec3(.130,.040,.048),mid.r)*(.55+.9*fine.r);
  meat=mix(meat,vec3(.028,.002,.014),vein);
  meat=mix(meat,vec3(.15,.11,.095),smoothstep(.55,.8,big.r)*.6);
  meat=mix(meat,vec3(.055,.030,.055),smoothstep(.5,.8,N(r*1.9+.2).r)*.7);
  h.alb=mix(a,meat,raw);
  h.rough=mix(.46,.30,smoothstep(.4,.8,fine.r)*.6+raw*.4);
  h.wet=.45+.55*max(raw,smoothstep(.38,.72,N(r*.9+uTime*.004).r));
  h.sss=.35+raw*.6;
  h.ao=ao*(1.-.25*smoothstep(.5,.2,pore.r));
  return h;
}

// stone of the shaft: courses of brick, slime, a black tide line
void stone(vec3 p, vec3 base, out vec3 alb, out vec3 n, out float rough, out float wet, out float ao){
  float a=atan(p.y,p.x), rowH=.155;
  float z=p.z+(N(vec3(a*.3,p.z*.2,.5)).r-.5)*.05;
  float row=floor(z/rowH);
  float count=25.;
  float u=a/6.28318*count+h11(row)*.9+mod(row,2.)*.5;
  float id=mod(floor(u),count)+row*31.;
  vec2 f=vec2(fract(u),fract(z/rowH));
  vec3 t=vec3(-sin(a),cos(a),0.);
  vec4 g1=N(p*1.4), g2=N(p*4.2+.3), pit=C(p*2.6);
  vec2 size=vec2(6.28318*1.3/count,rowH);
  vec2 edge=min(f,1.-f)*size-(g2.r-.5)*.018-(g1.r-.5)*.02;
  float d=min(edge.x,edge.y);
  float face=smoothstep(.004,.02+h11(id)*.012,d);
  vec2 side=vec2(f.x<.5?-1.:1., f.y<.5?-1.:1.);
  float bx=(1.-smoothstep(.0,.035,edge.x))*side.x*step(edge.x,edge.y+.012);
  float by=(1.-smoothstep(.0,.035,edge.y))*side.y*step(edge.y,edge.x+.012);
  n=normalize(base+t*(bx*.9+(h11(id+3.)-.5)*.35)+vec3(0,0,1)*(by*.9+(h11(id+7.)-.5)*.3));
  n=bump(n,grad(g2)*.6+grad(g1)*.5+grad(pit)*.45,.55);
  float tone=h11(id+1.);
  alb=mix(vec3(.052,.046,.040),vec3(.135,.105,.082),tone)*(.45+g1.r*.6+g2.r*.45);
  alb*=1.-.35*smoothstep(.55,.85,pit.r);
  alb=mix(vec3(.028,.026,.022),alb,face);
  float run=N(vec3(a*2.6,p.z*.22,.2)).r;
  float slime=smoothstep(.48,.72,run+.20-p.z*.13+(g2.r-.5)*.25);
  float moss=smoothstep(.55,.75,N(p*.8+.7).r+.12-p.z*.06)*(1.-slime*.4);
  alb=mix(alb,vec3(.028,.040,.012)*(.5+g2.r*1.3),moss);
  alb=mix(alb,vec3(.016,.022,.010),slime*.75);
  float tide=1.-smoothstep(.04,.2,p.z+(g1.r-.5)*.14);
  alb*=1.-.72*tide;
  rough=mix(.72,.22,max(slime,tide));
  wet=max(slime,tide)*.9+.08;
  ao=mix(.3,1.,face)*(.45+.55*smoothstep(-.02,.45,p.z));
}

void main(){
  vec3 p=vW, V=normalize(uEye-p);
  vec3 ng=dot(vN,vN)>1e-6?normalize(vN):V;
  if(dot(ng,V)<-.25) ng=-ng;
  vec3 col=vec3(0);
  float sh=shadowAt(p,ng);
  // what the creature hides of the sky and lamp bounce around it
  if(uMat==6){
    vec3 alb,n; float rough,wet,ao;
    stone(p,ng,alb,n,rough,wet,ao);
    ao*=.45+.55*smoothstep(0.,.3,length(p.xy-uBodyAt.xy)-.6+max(0.,p.z)*.8);
    col=shade(p,n,alb,rough,wet,0.,ao,sh,n);
  } else if(uMat==7){
    // black water, with the shaft and the sky in it
    float r=length(p.xy-uBodyAt.xy);
    vec3 g1=grad(N(vec3(p.xy*1.1,uTime*.05)))*.5+grad(N(vec3(p.xy*3.2+.4,uTime*.09)))*.3;
    float ring=cos(r*34.-uTime*5.)*exp(-max(0.,r-.6)*3.)*(.05+uMouth*.22+uHit*.5);
    vec2 dir=(p.xy-uBodyAt.xy)/max(r,.01);
    vec3 n=normalize(vec3(g1.xy*.11+dir*ring*.5,1.));
    vec3 R=reflect(-V,n);
    // where the mirrored ray meets the wall
    float A=dot(R.xy,R.xy), B=dot(p.xy,R.xy), K=dot(p.xy,p.xy)-1.69;
    float t=(-B+sqrt(max(0.,B*B-A*K)))/max(A,1e-4);
    vec3 q=p+R*t;
    vec3 refl=vec3(0);
    if(q.z<4.4){
      vec3 alb,sn; float rough,wet,ao;
      stone(q,vec3(-normalize(q.xy),0.),alb,sn,rough,wet,ao);
      vec3 L,E=lampAt(q,L);
      refl=alb*E*max(0.,dot(sn,L))*ao*.9;
    } else refl=SKY*.5;
    float F=.03+.97*pow(1.-max(0.,dot(n,V)),5.);
    vec3 L,E=lampAt(p,L);
    vec3 H=normalize(L+V);
    float near=smoothstep(.55,1.,r);
    col=refl*(F*1.6+.12)*near+E*ggx(max(0.,dot(n,H)),.09)*F*.03*sh*near+vec3(.0012,.0022,.0022);
    // scum
    float scum=smoothstep(.66,.8,N(vec3(p.xy*.9,.3+uTime*.006)).r+N(p*6.).r*.12);
    col+=scum*vec3(.020,.028,.014)*E*sh*.6;
  } else if(uMat==3){
    float along=vData.w;
    vec3 alb=mix(vec3(.15,.045,.028),vec3(.46,.39,.25),smoothstep(.04,.6,along));
    alb=mix(alb,vec3(.62,.58,.45),smoothstep(.7,1.,along));
    alb*=.65+.7*N(vec3(vObj.xy*.35,vObj.z*.9)+vW*2.).r;
    vec3 n=bump(ng,grad(N(vW*9.)),.12);
    float deep=smoothstep(-.12,.38,p.z-uBodyAt.z);
    col=shade(p,n,alb,.2,1.,.5,(.2+.8*deep)*(.45+.55*along),sh,n);
  } else if(uMat==5){
    // an eye: a wet ball, its iris under a clear dome
    vec3 f=normalize(uGaze);
    vec3 n=normalize(ng+f*.55*smoothstep(.83,.90,dot(ng,f)));
    vec3 o3=normalize(vObj);
    float front=o3.z;
    // look a little way into the eye, so the iris sits below the surface
    vec3 look=vec3(o3.xy,0.);
    float rr=length(look.xy), an=atan(look.y,look.x);
    vec3 sclera=mix(vec3(.085,.075,.058),vec3(.024,.012,.012),smoothstep(.42,.9,rr));
    float v1=1.-abs(N(o3*1.9+vData.y).r*2.-1.), v2=1.-abs(N(o3*4.1).r*2.-1.);
    float veins=max(smoothstep(.86,.98,v1),smoothstep(.9,1.,v2))*smoothstep(.42,.75,rr);
    sclera=mix(sclera,vec3(.060,.004,.003),veins*.85);
    sclera*=.75+.5*N(o3*2.7).r;
    float iris=smoothstep(.60,.55,rr)*step(0.,front);
    float fib=N(vec3(an*1.9,rr*.9,.3)).r*.6+N(vec3(an*5.,rr*1.8,.7)).r*.4;
    vec3 ic=mix(vec3(.20,.125,.045),vec3(.052,.062,.045),smoothstep(.14,.50,rr));
    ic*=.12+2.3*fib*fib;
    ic=mix(ic,vec3(.16,.10,.03),smoothstep(.6,.8,N(vec3(an*7.,rr*3.,.1)).r)*.5);
    ic*=1.-.85*smoothstep(.45,.60,rr);                      // dark ring
    float slit=length((look.xy+vec2((N(vec3(rr*2.,look.y*2.,vData.y)).r-.5)*.07,0.))*vec2(1./uPupil,1.05));
    float pup=smoothstep(.40,.46,slit+(N(vec3(an*3.,rr,0.)).r-.5)*.06);
    ic*=pup;
    vec3 alb=mix(sclera,ic,iris);
    // the lids throw their shade across the top of the ball
    float ao=vData.z*(1.-.75*smoothstep(-.05,.62,o3.y))*(.75+.25*smoothstep(-.8,-.2,o3.y));
    col=shade(p,n,alb,.06,.6,.25*(1.-iris),ao*smoothstep(-.1,.55,front),sh,n);
    // the lamp seen in the dome, and light caught at the back of the eye
    vec3 L,E=lampAt(p,L); vec3 H=normalize(L+V);
    col+=E*pow(max(0.,dot(n,H)),900.)*4.5*sh;
    col+=LAMP*pow(max(0.,dot(n,normalize(V+vec3(-.25,.35,.9)))),900.)*.5*ao;
    float shineBack=(1.-pup)*iris*pow(max(0.,dot(f,L)),10.);
    col+=vec3(.45,.60,.14)*shineBack*.10+ic*iris*.006;
    col*=smoothstep(-.3,.25,front);
  } else {
    float raw=vData.y, ao=vData.z;
    vec3 rest=vRest;
    Hide h=hide(rest,ng,raw,ao);
    if(uMat==2){
      h.alb=mix(vec3(.36,.29,.245),vec3(.10,.028,.030),smoothstep(.55,.95,raw))*(.7+.6*N(vW*5.).r);
      h.n=bump(ng,grad(N(vW*11.)),.2); h.sss=.7; h.rough=.35; h.wet=.9; h.ao=ao;
    }
    if(uMat==1){
      // the belly of an arm is pale and soft
      h.alb=mix(h.alb,vec3(.27,.20,.17)*(.55+.9*N(rest*3.).r),vData.y*.85);
      h.alb*=1.-.25*smoothstep(.6,.9,N(vec3(rest.x*2.,rest.y*2.,rest.z*5.)).r);
      h.sss=.5;
    }
    if(uMat==0){
      // the gullet goes to black
      float gul=vData.w;
      h.alb=mix(h.alb,vec3(.085,.006,.012)*(.4+N(rest*4.).r),gul);
      h.wet=mix(h.wet,.55,gul);
      h.rough=mix(h.rough,.45,gul);
      h.ao*=mix(1.,smoothstep(-.14,.34,rest.z),gul);
      sh*=mix(1.,smoothstep(-.05,.32,rest.z),gul);
    }
    col=shade(p,h.n,h.alb,h.rough,h.wet,h.sss,h.ao,sh,ng);
    if(uMat==0) col*=mix(1.,.25+.75*smoothstep(.02,.36,rest.z),vData.w);
    if(uMat==0) col+=vec3(.012,.0012,.0008)*uMouth*vData.w*smoothstep(.1,-.25,rest.z);
  }
  // the shaft's damp air between you and it
  float deep=clamp((uEye.z-p.z)/3.6,0.,1.);
  col*=1.-.18*deep;
  col+=vec3(.0011,.0022,.0026)*deep;
  if(any(isnan(col))||any(isinf(col))) col=vec3(0);
  o=vec4(clamp(col,0.,30.),1.);
}`;

export const LABEL_VS = `#version 300 es
layout(location=0) in vec4 a; // xy in clip space, uv
out vec2 uv;
void main(){uv=a.zw;gl_Position=vec4(a.xy,0,1);}`;

export const LABEL_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uTex; uniform float uA;
void main(){vec4 t=texture(uTex,uv);o=vec4(t.rgb,t.a)*uA;}`;

/** Keeps only what glares, at a quarter size. */
export const BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uPx;
void main(){
  vec3 c=vec3(0);
  for(int x=-1;x<=1;x+=2)for(int y=-1;y<=1;y+=2)c+=texture(uTex,uv+vec2(x,y)*uPx).rgb;
  c*=.25;
  o=vec4(c*smoothstep(.25,1.1,max(c.r,max(c.g,c.b))),1);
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
uniform sampler2D uTex, uBloom;
uniform float uGrain, uHit, uFlash;
uniform vec2 uRes;
vec3 aces(vec3 c){return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);}
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){
  vec2 d=uv-.5;
  vec2 f=d*dot(d,d)*(.006+uHit*.02);
  vec3 c=vec3(texture(uTex,uv-f).r,texture(uTex,uv).g,texture(uTex,uv+f).b);
  // the edges of the eye's view go soft
  float soft=smoothstep(.28,.62,length(d*vec2(1.,.8)));
  vec2 px=1.5/uRes;
  vec3 b=(texture(uTex,uv+px).rgb+texture(uTex,uv-px).rgb+texture(uTex,uv+px*vec2(1,-1)).rgb+texture(uTex,uv-px*vec2(1,-1)).rgb)*.25;
  c=mix(c,b,soft);
  c+=texture(uBloom,uv).rgb*.55;
  c*=1.-.82*smoothstep(.24,.74,length(d*vec2(.95,1.25)));
  c=mix(vec3(dot(c,vec3(.25,.6,.15))),c,.86);
  c=aces(c*1.16+uFlash*vec3(.05,.004,0.));
  c=pow(c,vec3(1./2.2));
  // shadows lean cold, light leans warm
  float l=dot(c,vec3(.299,.587,.114));
  c=mix(c*vec3(.90,1.0,1.04),c*vec3(1.04,.99,.93),smoothstep(.04,.45,l));
  c+=(h(gl_FragCoord.xy+uGrain)-.5)*(.045-.02*l);
  o=vec4(c,1);
}`;
