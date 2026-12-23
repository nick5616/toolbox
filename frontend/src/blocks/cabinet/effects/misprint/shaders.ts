/**
 * The sheet: paper, two halftone plates printed from the sound in pink and
 * teal (where both land, the ink goes navy), registration marks and the
 * printer's control strip.
 */
export const SHEET_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes;            // CSS pixels
uniform float uK, uNow, uSeed, uCell, uSpread, uDelay, uPlate, uJam, uHover;
uniform vec2 uCentre, uOff;   // middle of the print, offset between plates (px)
uniform float uR, uScale2;
uniform sampler2D uSound;     // 512 steps of the last 10 s: low, mid, high, level
uniform vec4 uNowLv;
const float TAU=6.2831853;
const vec3 PINK=vec3(1.,.20,.47), TEAL=vec3(.0,.585,.64), NAVY=vec3(.085,.14,.31);
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031+uSeed*.013);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}

// how much ink the sound puts at a point of the print (q relative to its middle)
float cover(vec2 q, float late){
  float r=length(q)/uR;
  if(r>1.16||r<.07) return 0.;
  float th=atan(q.y,q.x);
  // the hand goes round once in eight seconds; behind it is older sound
  float back=mod(uNow*TAU/8.-th,TAU)/TAU*8.;
  float wob=(ns(vec2(th*5.,r*7.))-.5)*.022+(ns(vec2(th*23.,r*19.))-.5)*.008;
  r+=wob;
  float at=(back+late)/10.;
  vec4 s=texture(uSound,vec2(at,.5))*.4+(texture(uSound,vec2(at-.008,.5))+texture(uSound,vec2(at+.008,.5)))*.22+(texture(uSound,vec2(at-.018,.5))+texture(uSound,vec2(at+.018,.5)))*.08;
  int band=r<.335?0:r<.565?1:r<.79?2:3;
  float a=band==0?.10:band==1?.35:band==2?.585:.815;
  float b=band==0?.325:band==1?.555:band==2?.78:1.04;
  float l=band==0?s.r:band==1?s.g:band==2?s.b:s.a;
  l=clamp(l*uSpread,0.,1.2);
  float e=.24+.56*pow(l,1.1);
  float m=(r-a)/(b-a);
  if(m<0.) return 0.;
  float body=smoothstep(e+.07,e-.07,m);
  float cov=clamp((.30+.95*l)*pow(max(0.,1.-m/e),.3)+.08,0.,1.)*body;
  // the newest ink is still wet and heavy
  cov*=1.+.35*exp(-back*5.);
  // where the hand is, the print is just being made
  cov*=smoothstep(0.,.18,8.-back);
  return cov;
}

// one plate: dots on a turned screen, each as big as the ink at its own middle
float plate(vec2 p, vec2 centre, float ang, float late, float scale){
  float c=cos(ang), s=sin(ang);
  mat2 turn=mat2(c,s,-s,c), back=mat2(c,-s,s,c);
  vec2 g=turn*p/uCell;
  vec2 id=floor(g);
  float a=0.;
  float aa=.9/(uCell*uK);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    vec2 cell=id+vec2(i,j)+.5;
    vec2 at=back*(cell*uCell);
    float cov=cover((at-centre)*scale,late);
    if(cov<.02) continue;
    float rad=sqrt(cov)*.70*(1.+(h(cell)-.5)*.10);
    // ink bleeds into the fibres
    float d=length(g-cell)+(ns(p*.55)-.5)*.13+(ns(p*.17+9.)-.5)*.07;
    a=max(a,smoothstep(rad+aa,rad-aa,d));
  }
  return a;
}

float mark(vec2 p, vec2 at){
  vec2 q=p-at;
  float ring=abs(length(q)-6.);
  float cross=min(max(abs(q.x)-.7,abs(q.y)-12.),max(abs(q.y)-.7,abs(q.x)-12.));
  return smoothstep(1.1,.2,min(ring-.6,cross));
}

void main(){
  vec2 p=vec2(uv.x,1.-uv.y)*uRes;
  // paper: warm, toothed, with fibres lying every way
  vec3 col=vec3(.962,.947,.912);
  col-=(ns(p*.9)-.5)*.030+(ns(p*.23)-.5)*.025+(h(floor(p*uK))-.5)*.022;
  for(int k=0;k<2;k++){
    vec2 cell=floor(p/23.)+float(k)*31.;
    float a=h(cell+1.)*TAU;
    vec2 d=vec2(cos(a),sin(a));
    vec2 q=p-(floor(p/23.)+.25+.5*vec2(h(cell+2.),h(cell+3.)))*23.;
    float along=clamp(dot(q,d),-6.,6.);
    col-=smoothstep(.8,.0,length(q-d*along))*(h(cell+4.)-.45)*.10;
  }
  // the sheet catches the light from the upper left
  col*=1.02-.09*length((p/uRes-vec2(.3,.2))*vec2(.8,1.));

  // a jammed press shears the sheet in steps
  float sheet=uJam>0.?(h(vec2(floor(p.y/17.),uJam))-.5)*26.*step(.55,h(vec2(floor(p.y/53.),uJam+3.))):0.;
  vec2 q=p+vec2(sheet,0.);

  vec2 one=uCentre-uOff*.5, two=uCentre+uOff*.5;
  float mottle=.86+.16*ns(p*.045)+.07*ns(p*.19);
  float a=plate(q,one,.26,0.,1.)*.95*mottle;
  float b=plate(q,two,1.31,uDelay,uScale2)*uPlate*(.92+.10*ns(p*.051+40.))*mottle;
  // inks multiply; the overlap turns deep navy
  vec3 inked=col*mix(vec3(1),PINK,a)*mix(vec3(1),TEAL,b);
  inked=mix(inked,NAVY*(col*1.05),a*b*.75);
  col=inked;

  // registration marks, out of true by as much as the plates are
  vec2 slip=clamp(uOff*.09,vec2(-13),vec2(13));
  vec2 corners[4]=vec2[4](vec2(28,28),vec2(uRes.x-28.,28),vec2(28,uRes.y-28.),vec2(uRes.x-28.,uRes.y-28.));
  for(int i=0;i<4;i++){
    if(i==0||i==2) continue; // the title and the caption sit there
    col*=mix(vec3(1),PINK,mark(p,corners[i]-slip));
    col*=mix(vec3(1),TEAL,mark(p,corners[i]+slip)*max(.15,uPlate));
  }
  // the control strip: one patch each for low, mid, high and level, inked as they are now
  float sx=uRes.x-60., sy=uRes.y*.5-62.;
  for(int i=0;i<8;i++){
    vec2 d=p-vec2(sx+16.,sy+float(i)*16.);
    if(max(abs(d.x),abs(d.y))<6.5){
      float lv=i<4?(i==0?uNowLv.r:i==1?uNowLv.g:i==2?uNowLv.b:uNowLv.a):(i==4?1.:i==5?.6:i==6?.3:.1);
      vec3 ink=i<4?PINK:(i<6?TEAL:NAVY);
      float dot_=smoothstep(.62,.5,length(fract(d/4.3)-.5)-clamp(lv,0.,1.)*.45+.28);
      col*=mix(vec3(1),ink,max(dot_,i>=4?lv*.9:0.));
    }
  }
  // the hand of the press: where new sound is being printed
  float th=mod(uNow*TAU/8.,TAU);
  vec2 dir=vec2(cos(th),sin(th));
  vec2 rel=p-one;
  float along=dot(rel,dir);
  float perp=abs(dot(rel,vec2(-dir.y,dir.x)));
  float hand=smoothstep(1.8,.6,perp)*step(uR*1.09,along)*step(along,uR*1.17);
  col=mix(col,NAVY,hand);
  // the plate under your hand shows its edge
  if(uHover!=0.){
    vec2 c=uHover<0.?one:two;
    float ring=smoothstep(1.4,.4,abs(length(p-c)-uR*1.06))*step(.5,fract(atan(p.y-c.y,p.x-c.x)*uR/11.));
    col*=mix(vec3(1),uHover<0.?PINK:TEAL,ring*.85);
  }
  o=vec4(col,1.);
}`;
