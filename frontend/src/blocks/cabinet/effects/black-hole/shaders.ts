/** Sky (lensed stars), stream ribbons, and the hole itself over them. Units: CSS pixels, y down. */
const COMMON = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}`;

export const SKY_FS = `#version 300 es
precision highp float;in vec2 uv;out vec4 o;
uniform vec2 uRes,uHole;uniform float uE,uRs,uLevel,uFlash,uTime;
${COMMON}
vec3 stars(vec2 p,float cell,float keep,float size){vec2 i=floor(p/cell),f=fract(p/cell)-.5;float r=h21(i);if(r<keep)return vec3(0);vec2 at=vec2(h21(i+3.1),h21(i+7.7))-.5;float d=length(f-at*.7)*cell;float tw=.75+.25*sin(uTime*.7+r*60.);vec3 tint=mix(vec3(.75,.84,1.),vec3(1.,.82,.62),h21(i+11.));return tint*exp(-d*d/(size*size))*tw*((r-keep)/(1.-keep));}
void main(){
 vec2 px=vec2(uv.x,1.-uv.y)*uRes;vec2 d=px-uHole;float r=max(length(d),1.);
 // the sky behind is seen through the hole's gravity
 vec2 src=uHole+d*(1.-uE*uE/(r*r));
 vec3 c=vec3(.0105,.0095,.0170);
 float neb=ns(src*.0042)*.6+ns(src*.011+9.)*.4;
 c+=vec3(.030,.016,.040)*smoothstep(.42,.95,neb)+vec3(.006,.016,.030)*smoothstep(.55,1.,ns(src*.0027+31.));
 c+=stars(src,26.,.80,1.05)*.75+stars(src,61.,.86,1.7)*.95;
 c+=vec3(.55,.24,.09)*exp(-pow((r-uRs)/(uRs*1.6),2.))*(.10+.22*uLevel+.5*uFlash);
 c*=1.-.45*pow(length((uv-.5)*vec2(1.,.9))*1.25,3.);
 o=vec4(c+(h21(px+fract(uTime))-.5)/200.,1.);
}`;

export const LINE_VS = `#version 300 es
layout(location=0) in vec2 aPos;layout(location=1) in float aSide;layout(location=2) in vec4 aColor;
uniform vec2 uRes;out float vSide;out vec4 vColor;
void main(){vSide=aSide;vColor=aColor;gl_Position=vec4(aPos.x/uRes.x*2.-1.,1.-aPos.y/uRes.y*2.,0.,1.);}`;

export const LINE_FS = `#version 300 es
precision mediump float;in float vSide;in vec4 vColor;out vec4 o;
void main(){float s=abs(vSide);float core=smoothstep(.34,.10,s);float halo=exp(-s*s*5.5)*.20;o=vec4(vColor.rgb*vColor.a*(core+halo),1.);}`;

export const HOLE_FS = `#version 300 es
precision highp float;in vec2 uv;out vec4 o;
uniform vec2 uRes,uHole;uniform float uRs,uClose,uFlash,uInvert,uTime,uSpin,uHeat;uniform float uDisc[48];
${COMMON}
float disc(float a){float x=fract(a)*48.;int i=int(x);float f=fract(x);return mix(uDisc[i%48],uDisc[(i+1)%48],f);}
void main(){
 vec2 px=vec2(uv.x,1.-uv.y)*uRes;vec2 d=(px-uHole)/uRs;float r=length(d);
 float aa=1.6/uRs;float shadow=1.-smoothstep(.97-aa,.97+aa,r);
 vec3 c=vec3(0);
 // photon ring: thin, fierce, brighter on the side coming toward us
 float ang=atan(d.y,d.x);float beam=1.-.45*cos(ang-.35);
 float ring=exp(-pow((r-1.035)*uRs/1.6,2.))*1.5+exp(-pow((r-1.11)*uRs/3.2,2.))*.45+exp(-max(0.,r-1.)*7.)*.55*step(.97,r);
 c+=vec3(1.,.80,.52)*ring*beam*(.62+.5*uHeat+.35*uClose+1.4*uFlash);
 // the accretion disc is the last moments of sound wound round the hole
 float th=-.16;vec2 q=mat2(cos(th),sin(th),-sin(th),cos(th))*d;
 vec2 e=vec2(q.x,q.y/.23);float er=length(e);float ea=atan(e.y,e.x);
 float lv=disc(ea/6.28318+uSpin);
 float band=smoothstep(1.22,1.5,er)*(1.-smoothstep(1.9,3.3,er));
 float grain=.55+.45*ns(vec2(er*13.,ea*3.+uSpin*40.)) ;
 float streak=.6+.4*sin(er*27.+ns(vec2(ea*5.-uSpin*30.,er*4.))*5.);
 float front=smoothstep(-.06,.06,q.y);
 vec3 hot=mix(vec3(.95,.30,.10),vec3(1.,.86,.62),smoothstep(2.6,1.3,er));
 float amp=(.07+lv*1.25)*(.35+.65*uClose+.25*uHeat);
 float dopp=1.-.62*cos(ea);
 c+=hot*band*grain*streak*amp*dopp*max(front,1.-shadow)*.95;
 // and its far side, bent up and over the top
 float over=exp(-pow((r-1.34)/.17,2.))*smoothstep(.15,-.55,d.y);
 c+=hot*over*amp*dopp*.55*(.7+.3*ns(vec2(ang*9.+uSpin*30.,r*9.)));
 // inside out: the shadow opens into light
 vec3 inside=vec3(.0015,.001,.004);
 if(uInvert>0.001){float w=ns(vec2(ang*4.,r*6.-uTime*9.));inside=mix(inside,vec3(1.,.90,.72)*(1.15-r*.55)*(.75+.5*w),uInvert);c+=vec3(1.,.75,.45)*uInvert*exp(-pow((r-1.-uInvert*2.2)*3.,2.));}
 vec3 base=inside*shadow*(1.-band*front*.85);
 c=c*(1.-.0)+base;
 o=vec4(c,shadow*(1.-band*front*.6));
}`;
