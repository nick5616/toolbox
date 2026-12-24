export const VS = `#version 300 es
in vec2 a_pos;
void main(){ gl_Position = vec4(a_pos,0.,1.); }`;

const COMMON = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
uniform vec2 uRes;      // css px
uniform float uDpr, uU, uPan, uTime;
uniform vec3 uSilk;
float h21(vec2 p){ uvec2 q=uvec2(ivec2(p)+ivec2(4096)); uint h=q.x*1597334677u ^ q.y*3812015801u; h*=2654435761u; return float(h>>8)/16777216.; }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ return vn(p)*.5+vn(p*2.03+7.1)*.3+vn(p*4.11+3.7)*.2; }
vec2 screenPos(){ vec2 f=gl_FragCoord.xy/uDpr; return vec2(f.x, uRes.y-f.y); }
float weave(vec2 q){ float a=vn(vec2(q.x*.75, q.y*.06))-.5, b=vn(vec2(q.x*.06, q.y*.75))-.5; return a+b; }
uniform sampler2D uArt; // the song's cover, mipmapped, mirrored at its edges
uniform float uArtOn;
// the cover's colour ground as a mineral: every hue kept, nothing pure black or white, sitting in the silk
vec3 mineral(vec3 s){
  float L=dot(s,vec3(.299,.587,.114));
  vec3 c=clamp(vec3(.15+pow(L,.92)*.68)+(s-L)*1.14, 0., 1.);
  return mix(c, c*uSilk*1.22, .34);
}
`;

export const PAPER_FS = `${COMMON}
uniform vec4 uDisc;     // x, y, r, on
void main(){
  vec2 p=screenPos(); vec2 q=vec2(p.x+uPan, p.y)/uU;
  vec3 c=uSilk;
  c *= 1. + (fbm(q/260.)-.5)*.13 + (fbm(q/41.+9.)-.5)*.035;
  c = mix(c, c*vec3(.97,.955,.89), smoothstep(.45,.85,fbm(q/130.+31.)));
  c += weave(q*1.4)*.038 + (vn(q*1.1)-.5)*.022;
  // fibres
  float fib=smoothstep(.83,.96,vn(vec2(q.x*.09+q.y*.21, q.x*.6-q.y*.33)));
  c -= fib*.035;
  // foxing
  c = mix(c, vec3(.62,.47,.28), smoothstep(.93,.99,vn(q/6.+77.))*smoothstep(.6,.8,vn(q/90.))*.25);
  // the sky deepens a little at the top
  c *= 1. - smoothstep(.35,0.,p.y/uRes.y)*.055;
  c *= 1. - pow(abs(p.y/uRes.y-.5)*2.,6.)*.07;
  if(uArtOn>.5){ // one song: its cover, very faint, soaked into the far sky
    float side=uRes.y*.92;
    vec2 g=(p-vec2(uRes.x*.5, uRes.y*.36))/side;
    vec2 w=vec2(fbm(q/47.)-.5, fbm(q/47.+23.)-.5);
    float m=1.-smoothstep(.2,.56, length(g*vec2(.82,1.))+(fbm(q/70.+5.)-.5)*.34);
    if(m>0.){
      vec3 art=mineral(textureLod(uArt, g+.5+w*.035, max(0., log2(384./(side*uDpr))+1.2)).rgb);
      c=mix(c, c*art*1.42, m*.25*(1.+weave(q*1.4)*.5));
    }
  }
  if(uDisc.w>.5){
    vec2 d=p-uDisc.xy; float r=uDisc.z*(1.+(vn(d/uU/5.+3.)-.5)*.045);
    float inside=1.-smoothstep(r-1., r+.6, length(d));
    vec2 cell=floor((d+vec2(vn(d/uU/9.), vn(d/uU/9.+4.))*uU*3.)/(uDisc.z*.3));
    float leaf=h21(cell+11.);
    vec3 gold=mix(vec3(.72,.53,.17), vec3(.93,.76,.37), leaf);
    gold=mix(gold, vec3(1.,.92,.62), pow(max(0.,1.-length(d/uDisc.z+vec2(.35,.4))),2.)*.55);
    vec2 fr=fract((d+vec2(vn(d/uU/9.), vn(d/uU/9.+4.))*uU*3.)/(uDisc.z*.3));
    float seam=max(step(fr.x,.06), step(fr.y,.06));
    gold*=1.-seam*.09; gold+=(vn(q*.8)-.5)*.14;
    float crack=smoothstep(.985,1.,vn(q/2.2))*.6;
    c=mix(c, gold, inside*(.96-crack));
    c=mix(c, vec3(.8,.62,.28), (1.-inside)*exp(-max(0.,length(d)-r)/(uDisc.z*.5))*.14);
  }
  o=vec4(c,1.);
}`;

export const RANGE_FS = `${COMMON}
uniform highp sampler2D uData; // row0: crest0..2, mask ; row1: pale, lush, flat, wet
uniform float uBase, uAmp, uSeed, uKind, uCols, uFar, uBarPx;
uniform vec3 uTop, uMid, uFoot;
// The cover across one range. It is pinned to the bars (so it travels with the
// land), at whichever power of two keeps it about a mountain wide, cross-fading
// from one to the next while zooming.
vec3 cover(float x, float y, float wide){
  float lv=log2(wide/uBarPx), i=floor(lv), f=smoothstep(.3,.7,lv-i);
  float a=exp2(i), b=a*2.;
  float lod=log2(384./(a*uBarPx*uDpr));
  vec3 one=textureLod(uArt, vec2(x/a, y), max(0.,lod)).rgb;
  if(f>0.) one=mix(one, textureLod(uArt, vec2(x/b, y), max(0.,lod-1.)).rgb, f);
  return one;
}
vec4 data(float col,int row){ float c=clamp(col,0.,uCols-1.001); int i=int(floor(c)); return mix(texelFetch(uData,ivec2(i,row),0), texelFetch(uData,ivec2(min(i+1,int(uCols)-1),row),0), fract(c)); }
void main(){
  vec2 p=screenPos(); vec2 q=vec2(p.x+uPan, p.y)/uU;
  float perCol=uRes.x/uCols; float col=p.x/perCol-.5;
  vec4 d0=data(col,0), d1=data(col,1);
  float mask=d0.w, pale=d1.x, lush=d1.y, flatn=d1.z, wet=d1.w;
  if(mask<=.002) discard;
  vec2 q2=q+vec2(uSeed*13.7, uSeed*7.3);
  vec4 l=data(col-3./perCol,0), r=data(col+3./perCol,0);
  float fray=(vn(q2*.42)-.5)*1.7+(vn(q2*1.3)-.5)*.8;
  float grain=vn(q2*.85)*.55+vn(q2*2.3)*.45;
  float wv=weave(q*1.4);
  vec3 ink=vec3(.075,.11,.125);
  vec4 acc=vec4(0.);
  for(int k=0;k<3;k++){
    float cy= k==0?d0.x:(k==1?d0.y:d0.z);
    float d=(p.y-cy)/uU+fray;
    float tall=(uBase-cy)/uU;
    if(d<-3.5||tall<1.5) continue;
    float slope=clamp(((k==0?r.x-l.x:(k==1?r.y-l.y:r.z-l.z))/uU)/6.,-2.6,2.6);
    float depth=max(tall, uAmp/uU*.28);
    float t=d/depth;
    vec3 c=mix(uTop, uMid, smoothstep(.02,.34,t+(fbm(q2/34.)-.5)*.22));
    c=mix(c, uFoot, smoothstep(.36,.92,t+(fbm(q2/57.+4.)-.5)*.35));
    vec3 pool=uTop*.62;
    float soaked=0.;
    if(uArtOn>.5){
      // the pigment is dragged down the slope by the brush and bleeds in the wet
      float drag=vn(vec2((q2.x - d*slope*.75)/3.1, q2.y/27.))-.5;
      vec2 bleed=vec2(fbm(q2/29.)-.5, fbm(q2/29.+19.)-.5);
      float high=max(uAmp/uU*1.12, 230.);
      // hung partly from the crest, so the picture bends with the ridge
      float vy=(p.y-mix(uBase-uAmp, cy, .4))/uU/high + .02 + bleed.y*.1 + drag*.024;
      float wide=max(high*1.9, 560.)*uU;
      float x=(p.x+uPan + (bleed.x*30. - d*slope*.3 + drag*4.)*uU)/uBarPx + (uSeed*.29+float(k)*.21)*wide/uBarPx;
      vec3 art=mineral(cover(x, vy, wide));
      art*=mix(.6, 1., smoothstep(0.,.24,t+(fbm(q2/22.)-.5)*.12)); // darker up at the ridge
      c=mix(art, mix(uSilk, art, .6), smoothstep(.55,.98,t+(fbm(q2/57.+4.)-.5)*.35));
      pool=c*.34;
      soaked=1.;
    }
    float body=smoothstep(-.7,.9,d);
    float fade=1.-smoothstep(k==0?.5:.3, k==0?1.04:.82, t+(fbm(vec2(q2.x/46.,q2.y/90.))-.5)*.34-lush*.2);
    float a=body*fade*(k==0?.95:.9);
    // folds: broad light and shade running down from the crest
    float fold=fbm(vec2((q2.x - d*slope*.55 - slope*7.)/19. + float(k)*5., q2.y/150.));
    c*=1.+(fold-.5)*.5*(1.-smoothstep(.25,.8,t))*(1.-flatn);
    c=mix(c, uSilk, smoothstep(.55,.82,fold)*.2*smoothstep(.05,.3,t)*(1.-pale)*(1.-flatn));
    // hemp-fibre strokes down the slope
    float hemp=vn(vec2((q2.x - d*slope*.75 + vn(q2/21.)*7.)/2.1, q2.y/17.+float(k)*3.));
    float stroke=smoothstep(.6,.83,hemp)*smoothstep(1.5,9.,d)*(1.-smoothstep(.12,.62,t))*(1.-pale)*(1.-flatn);
    c=mix(c, ink, stroke*(.42-.06*soaked));
    // contour strokes that follow the ridge
    float cont=vn(vec2(q2.x/26., (d+vn(q2/19.)*8.)/2.6+float(k)*11.));
    c=mix(c, ink, smoothstep(.68,.88,cont)*smoothstep(3.,8.,d)*(1.-smoothstep(.16,.5,t))*(.3+.08*soaked)*(1.-pale));
    // granulation: heavy pigment settles in the silk's valleys
    c*=1.+(grain-.5)*.3+wv*.09;
    a*=1.-smoothstep(.5,.92,grain)*.24*smoothstep(.12,.8,t);
    c+=step(.992,h21(floor(q2*1.1)))*(1.-smoothstep(0.,.45,t))*.22*(1.-pale);
    // wet edge: pigment pooled just under the crest
    c=mix(c, pool, (1.-smoothstep(1.,5.5+soaked*2.5+wet*9.,d))*(.55+.2*soaked));
    if(lush>0.){
      float moss=smoothstep(.56,.7,vn(q2/4.2+float(k)*9.))*(1.-smoothstep(12.,80., d+vn(q2/23.)*50.-25.));
      c=mix(c, mix(vec3(.04,.15,.10), vec3(.30,.40,.12), step(.6,vn(q2/11.))), moss*lush*.92);
      a=max(a, moss*lush*.9*smoothstep(-9.,-2.,d+(vn(q2/6.)-.5)*9.));
      c=mix(c, c*vec3(.82,1.04,.86)*1.04, lush*.5);
    }
    if(wet>0.){ c=mix(c, c*c*1.25, wet*.6); a=min(1.,a*(1.+wet*.15)); c+=smoothstep(.7,.9,vn(q2/14.+uTime*.4))*wet*.1; }
    if(pale>0.){ c=mix(c, mix(uSilk, vec3(dot(c,vec3(.33))), .45), pale*.78); }
    if(flatn>0.){
      c=mix(mix(uMid, vec3(.63,.40,.17), .8), uSilk*.9, smoothstep(.1,1.,t)*.3+(vn(q2/23.)-.5)*.5);
      float vein=1.-smoothstep(.02,.09,abs(fract((q2.x+d*1.7)/17.)-.5));
      c*=1.-vein*.16*smoothstep(3.,8.,d);
      a=body*(1.-smoothstep(.86,1.,t))*.9;
    }
    // the brush line along the crest
    float press=vn(vec2(q2.x/27., float(k)*5.+uSeed));
    float lw=(k==0?.6+3.1*press*press:.4+1.5*press*press)*(1.-uFar*.45)*(flatn>0.?.55:1.);
    float line=(1.-smoothstep(lw*.55, lw*1.15, abs(d-lw*.35)))*smoothstep(.12,.45,vn(q2*vec2(.11,.9))+press*.5);
    float la=line*(k==0?.82+.1*soaked:.5+.14*soaked)*(1.-pale*.6);
    c=mix(c, ink, la); a=max(a, la);
    if(uKind>.5){ // cloud-soft texture parts
      float band=.55+.45*sin((d/7.+fbm(q2/60.)*5.)); c=mix(mix(uSilk, soaked>0.?c:uMid, .55+.2*soaked), soaked>0.?pool:uTop, line*.6); a=body*(1.-smoothstep(.15,.75,t))*(.3+.3*band)+line*.3;
    }
    // far ranges sit back in the air
    c=mix(c, uSilk, uFar*.16);
    a=clamp(a,0.,1.);
    acc=vec4(c*a,a)+acc*(1.-a);
  }
  o=acc*smoothstep(0.,1.,mask);
}`;

export const MIST_FS = `${COMMON}
uniform float uBase, uAmp, uSeed, uStrength;
void main(){
  vec2 p=screenPos(); vec2 q=vec2(p.x+uPan, p.y)/uU;
  float y=(p.y-uBase)/uU;
  float n=fbm(vec2(q.x/190.+uSeed*3.+uTime*.05, q.y/34.));
  float n2=fbm(vec2(q.x/61.-uTime*.08+uSeed, q.y/13.));
  float top=-uAmp/uU*(.04+.17*n);
  float a=smoothstep(top-22., top+10., y+(n2-.5)*22.)*(1.-smoothstep(4.,52., y));
  a*=smoothstep(.22,.72,n*.7+n2*.3)*uStrength;
  vec3 c=uSilk*1.035+weave(q*1.4)*.03;
  o=vec4(c*a,a);
}`;
