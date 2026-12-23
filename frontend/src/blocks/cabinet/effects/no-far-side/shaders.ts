/**
 * The shaft, marched: galleries with arches and niches all the way down, broken
 * bridges and chains across it, haze, and at the far end (which there isn't)
 * an eye. Sound travels down it as light: what you hear now is lit near you,
 * what you heard a moment ago is further below.
 */
export const SHAFT_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes;
uniform float uCam, uRoll, uTilt, uNow, uWake, uBreath, uDeep, uSpeed, uSink, uLight, uBlink, uPupil, uSize, uPass, uHeld, uSeed;
uniform vec2 uGaze;
uniform sampler2D uEcho;          // 256 across: the last 8 seconds, loudness and top

const float H=4.6;
float h1(float n){return fract(sin(n*91.3458+uSeed*.137)*47453.5453);}
float h3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float ns(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+1.),f.x),f.y),f.z);}
float level(float z){return mod(floor(z/H),64.);}

float arch(vec2 q,float w,float tall){          // a doorway with a round head
  vec2 p=vec2(abs(q.x),q.y);
  float body=max(p.x-w,max(-p.y,p.y-tall));
  return min(body,max(length(vec2(q.x,q.y-tall))-w,tall-q.y));
}

// x: distance, y: which stone (0 wall, 1 ledge, 2 column, 3 bridge, 4 chain)
vec2 map(vec3 p){
  float R=uSize;
  float r=length(p.xy);
  float a=atan(p.y,p.x);
  float k=level(p.z), h=mod(p.z,H);
  float sector=6.28318/10.;
  float aw=a+h1(k)*6.28;
  float au=mod(aw,sector)-sector*.5;
  // wall with its niches
  vec2 n=vec2(au*R,(H-.05)-h);                  // stands on the ledge below, head up
  float niche=max(arch(n,.72,1.9),r-(R+1.5));
  vec2 res=vec2(max(R+.55-r,-niche),0.);
  // the gallery floor, with a moulded lip
  float z=mod(p.z+H*.5,H)-H*.5;
  float inner=R-.85-.25*step(.7,h1(k+3.));
  float ledge=max(inner-r,abs(z-.16)-.16);
  ledge=min(ledge,length(vec2(r-inner,z-.14))-.2);
  ledge=min(ledge,max(inner+.35-r,abs(z-.5)-.2));
  if(ledge<res.x) res=vec2(ledge,1.);
  // columns round the edge, and the arches they carry
  float cs=6.28318/14.;
  float ca=mod(a+h1(k+7.)*6.28,cs)-cs*.5;
  vec2 c=vec2(r-(inner+.28),ca*r);
  float col=length(c)-.13-.03*sin(h*1.4)-.09*(smoothstep(.55,.2,abs(h-.75))+smoothstep(.45,.15,abs(h-(H-1.15))));
  float band=max(max(abs(r-(inner+.3))-.16,h-H),(H-1.2)-h);
  vec2 q=vec2(ca*(inner+.3),h-(H-1.2));
  band=max(band,-(length(q*vec2(1.,1.15))-cs*(inner+.3)*.42));
  float colu=min(max(col,h1(k+11.)<.12&&h1(floor((a+h1(k+7.)*6.28)/cs))<.5?h-1.3:-1e3),band);
  if(colu<res.x) res=vec2(colu,2.);
  // broken bridges reaching out into the dark
  if(h1(k+19.)<.34){
    float th=h1(k+23.)*6.28;
    vec2 d=vec2(cos(th),sin(th));
    float along=dot(p.xy,d), across=dot(p.xy,vec2(-d.y,d.x));
    float reach=2.1+1.6*h1(k+29.)+(ns(p*3.1)-.5)*.8;
    float br=max(max(abs(across)-.38,abs(z-.1)-.14-.1*smoothstep(3.,5.,along)),reach-along);
    if(br<res.x) res=vec2(br,3.);
  }
  // two chains that go all the way down
  for(int i=0;i<2;i++){
    float fi=float(i);
    vec2 at=vec2(cos(fi*2.6+1.),sin(fi*2.6+1.))*(2.1+fi*.6);
    at+=.12*vec2(sin(p.z*.13+uNow*.5+fi),cos(p.z*.11+uNow*.4));
    float link=sin(p.z*11.);
    float ch=max(length(p.xy-at)-.018-.028*abs(link),p.z-uCam-9.-fi*3.);
    if(ch<res.x) res=vec2(ch*.7,4.);
  }
  return res;
}

vec3 normal(vec3 p){
  const vec2 e=vec2(1,-1)*.012;
  return normalize(e.xyy*map(p+e.xyy).x+e.yyx*map(p+e.yyx).x+e.yxy*map(p+e.yxy).x+e.xxx*map(p+e.xxx).x);
}

// what the echo lights at a distance below you
vec2 echo(float below){
  float ago=max(below,0.)/(H*2.2)*uPass;
  vec2 e=texture(uEcho,vec2(clamp(ago/8.,0.,1.),.5)).rg;
  // only the peaks light anything, so it travels as separate waves
  e.x=pow(e.x,2.6);
  return e*exp(-max(below,0.)*.018);
}
// it comes back lower: further down is deeper colour
vec3 tone(float below){
  float t=clamp(below/40.*(.35+uSink),0.,1.);
  return mix(mix(vec3(.62,.86,.95),vec3(.30,.36,.80),smoothstep(0.,.5,t)),vec3(.62,.10,.16),smoothstep(.45,1.,t));
}

// ---------- what is at the end ----------
vec3 thing(vec2 e,float far){
  float R=(uSize*.92)/far*(1.+.03*uBreath);
  vec2 q=e/R;
  float l=length(q);
  float a=atan(q.y,q.x);
  vec3 col=vec3(0.);
  // vast folds of hide around it, and limbs that stir
  float fold=ns(vec3(q*2.2,uNow*.04))*.6+ns(vec3(q*6.,uNow*.07))*.4;
  float ridge=pow(1.-abs(sin(q.y*7.*(1.+.15*abs(q.x))+fold*5.)),3.);
  float near=smoothstep(2.3,1.0,l);
  float hide=(.25+.75*fold)*near;
  col+=vec3(.045,.050,.058)*hide*(1.+1.6*ridge)*(.4+uWake);
  float arm=sin(a*7.+sin(l*2.4-uNow*.35)*1.6+fold*2.);
  col*=1.-.75*smoothstep(.45,.9,arm)*smoothstep(1.,1.7,l);
  col+=vec3(.05,.07,.09)*smoothstep(.93,1.,arm)*smoothstep(1.1,1.6,l)*smoothstep(3.2,1.4,l);
  // the lids
  float open=clamp(uWake*1.7-.04,0.,1.)*uBlink;
  float x=clamp(q.x,-1.25,1.25);
  float shape=max(0.,1.-x*x/1.56);
  float up=open*.72*pow(shape,.8)+(fold-.5)*.05, dn=open*.55*pow(shape,.9)+(fold-.5)*.05;
  float inside=smoothstep(-.015,.035,min(up-q.y,q.y+dn))*step(abs(q.x),1.25)*step(.001,open);
  // eyeball
  vec2 g=q-uGaze*.28;
  float gl=length(g);
  float ga=atan(g.y,g.x);
  float fibre=ns(vec3(ga*9.,gl*3.,uSeed))*.55+ns(vec3(ga*23.,gl*7.,2.))*.45;
  vec3 ball=vec3(.075,.062,.055)*(.6+.8*ns(vec3(q*9.,1.)))+vec3(.16,.015,.01)*smoothstep(.62,.95,ns(vec3(a*14.+ns(vec3(q*5.,3.))*3.,l*3.,4.)));
  float iris=smoothstep(.86,.82,gl);
  vec3 ic=mix(vec3(1.,.60,.10),vec3(.30,.45,.18),smoothstep(.12,.55,gl+fibre*.25-.12));
  ic*=.35+1.25*fibre*fibre;
  ic*=1.-.85*smoothstep(.66,.84,gl);
  ic+=vec3(.9,.5,.1)*exp(-pow((gl-.3-.05*fibre)*9.,2.))*.5;
  ball=mix(ball,ic,iris);
  float slit=length(g*vec2(1./(.045+.11*uPupil),1./(.68+.05*uPupil)));
  ball=mix(ball,vec3(.002),smoothstep(1.08,.9,slit)*iris);
  // wet: one hard highlight, one soft
  ball+=vec3(1.,.96,.9)*(smoothstep(.055,.02,length(q-vec2(-.19,.20)-uGaze*.07))*.9+exp(-length(q-vec2(.28,-.16))*14.)*.25);
  // the ball turns away into its socket
  ball*=smoothstep(-.02,.22,min(up-q.y,q.y+dn))*.85+.15;
  ball*=smoothstep(1.3,.55,l)*.9+.1;
  col=mix(col,ball*(.7+1.1*uWake),inside);
  // the rims of the lids catch light; shut, a thread of it leaks out
  float rim=(exp(-abs(q.y-up)*30.)+exp(-abs(q.y+dn)*34.))*smoothstep(1.28,.8,abs(q.x));
  col+=vec3(.16,.12,.10)*rim*(.25+uWake)*(1.-.5*inside);
  col+=vec3(.55,.34,.12)*exp(-abs(q.y-(fold-.5)*.07)*28.)*smoothstep(1.2,.3,abs(q.x))*(1.-open)*(.12+.25*uBreath);
  return col;
}

void main(){
  vec2 s=(uv*2.-1.)*vec2(uRes.x/uRes.y,1.);
  vec3 rd=normalize(vec3(s*.86,1.));
  // tilt away from straight down, then turn about the shaft
  float ct=cos(uTilt),st=sin(uTilt);
  rd=vec3(rd.x,rd.y*ct+rd.z*st,rd.z*ct-rd.y*st);
  float cr=cos(uRoll),sr=sin(uRoll);
  rd.xy=mat2(cr,sr,-sr,cr)*rd.xy;
  vec3 ro=vec3(.16*sin(uNow*.21),.14*cos(uNow*.17),uCam);
  ro.z=max(ro.z,0.);

  // how far down it has risen: nearer as it wakes, never arriving
  float deepest=mix(30.,15.,clamp(uWake,0.,1.));
  float tEnd=rd.z>.3?min(deepest/rd.z,75.):75.;
  float t=.15, m=-1.;
  for(int i=0;i<110;i++){
    vec3 p=ro+rd*t;
    vec2 d=map(p);
    if(d.x<.004*(1.+t*.12)){m=d.y;break;}
    t+=d.x*.82;
    if(t>tEnd) break;
  }
  vec2 ee=rd.z>.05?rd.xy/rd.z:vec2(9.);
  // the glow that rises from below, strongest down the middle
  vec3 rise=mix(vec3(.030,.052,.070),vec3(.090,.040,.040),uDeep)*(.55+.9*uWake+.25*uBreath);
  vec3 haze=vec3(.012,.020,.030)+rise*exp(-dot(ee,ee)*3.5);
  vec3 col;
  if(m<0.){
    col=haze*.45+thing(ee,deepest)*(1.15-.25*smoothstep(20.,45.,deepest));
    // the echo, seen far down as rings in the haze
    for(int i=0;i<3;i++){
      float below=18.+float(i)*14.;
      float rad=(uSize-1.)/below;
      col+=tone(below)*echo(below).x*exp(-pow((length(ee)-rad)*below*1.5,2.))*.10*step(.05,rd.z);
    }
  } else {
    vec3 p=ro+rd*t;
    vec3 n=normal(p);
    float grain=ns(p*3.3)*.6+ns(p*11.)*.4;
    float blocks=ns(floor(vec3(atan(p.y,p.x)*9.,p.z*2.2,m))+.5);
    vec3 stone=mix(vec3(.050,.060,.070),vec3(.125,.115,.10),blocks*.7+grain*.3);
    // damp streaks running down
    float wet=smoothstep(.55,.8,ns(vec3(atan(p.y,p.x)*14.,p.z*.35,5.)));
    stone*=1.-.45*wet;
    if(m==4.) stone=vec3(.035,.028,.022);
    float ao=clamp(map(p+n*.35).x/.35,0.,1.)*.6+clamp(map(p+n*1.1).x/1.1,0.,1.)*.4;
    ao=.15+.85*ao;
    float below=p.z-ro.z;
    // your own lamp
    vec3 L=ro+vec3(0,0,-.4)-p; float ld=length(L); L/=ld;
    float dif=max(dot(n,L),0.);
    float spec=pow(max(dot(reflect(-L,n),-rd),0.),24.);
    col=stone*ao*(dif*vec3(1.,.76,.50)*15./(7.+ld*ld)+.018);
    col+=vec3(1.,.9,.75)*spec*wet*4./(10.+ld*ld)*ao;
    // the echo's light, from the middle of the shaft
    vec2 ev=echo(below);
    vec2 inward=-p.xy/max(length(p.xy),.01);
    float face=max(dot(n.xy,inward),0.)*.8+max(-n.z,0.)*.25+.08;
    col+=stone*tone(below)*ev.x*face*ao*4.2;
    // a bright line under each gallery, ringing as it passes
    float z=mod(p.z+H*.5,H)-H*.5;
    if(m==1.) col+=tone(below)*smoothstep(.09,.0,abs(z-.14))*smoothstep(uSize-.55,uSize-.85,length(p.xy))*(ev.x*1.5+.006)*(.6+.4*ev.y);
    // lamps in a few of the niches
    float r=length(p.xy);
    if(m==0.&&r>uSize+.62){
      float k=level(p.z);
      float cell=floor((atan(p.y,p.x)+h1(k)*6.28)/(6.28318/10.));
      float lit=step(.78,h1(cell*7.+k*3.));
      col+=vec3(1.,.52,.18)*lit*smoothstep(uSize+1.,uSize+2.05,r)*(.14+1.1*ev.x)*(.8+.2*ns(vec3(uNow*6.,cell,k)));
      col*=.55;
    }
    // light from whatever is down there, on the undersides
    col+=rise*max(-n.z,0.)*stone*5.;
    float f=1.-exp(-max(t-4.,0.)*.070);
    col=mix(col,haze,f);
  }
  // held: the air freezes pale at the edges
  float edge=smoothstep(.55,1.55,length(uv*2.-1.));
  col=mix(col,vec3(.55,.68,.75)*(.5+.5*ns(vec3(uv*uRes*.02,0.))),uHeld*edge*.45);
  // dust hanging in the air, streaking when you fall
  for(int i=0;i<3;i++){
    float fi=float(i);
    float plane=2.4+fi*2.3;
    float z0=(floor(uCam/plane)+1.)*plane;
    float d=(z0-ro.z)/max(rd.z,.001);
    if(rd.z<.05||d>t||d>18.) continue;
    vec2 w=(ro.xy+rd.xy*d)*1.7+vec2(mod(floor(uCam/plane)+fi*7.,31.),fi*3.1);
    vec2 id=floor(w);
    vec2 c=vec2(h3(vec3(id,1.)),h3(vec3(id,2.)))*.6+.2;
    vec2 v=fract(w)-c;
    vec2 dir=normalize(ro.xy+rd.xy*d+1e-4);
    float along=dot(v,dir), across=length(v-dir*along);
    float mote=smoothstep(.028,.0,length(vec2(along/(1.+uSpeed*9.),across)))*step(.7,h3(vec3(id,3.)));
    col+=vec3(.55,.66,.72)*mote*smoothstep(.3,2.,d)*exp(-d*.12)*(.5+uSpeed);
  }
  // wind in the eyes
  float streak=pow(ns(vec3(atan(s.y,s.x)*34.,length(s)*1.6-uNow*9.,0.)),6.);
  col+=vec3(.30,.38,.45)*streak*uSpeed*smoothstep(.6,1.9,length(s))*.7;
  col*=1.-.68*edge;
  col=col/(1.+col*.45);
  col=pow(max(col,0.),vec3(.4545));
  col+=(h3(vec3(gl_FragCoord.xy,fract(uNow)*60.))-.5)*.022;
  o=vec4(clamp(col,0.,1.),1.);
}`;
