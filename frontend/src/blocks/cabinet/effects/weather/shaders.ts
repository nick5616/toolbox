/**
 * The ink landscape, painted in one pass: paper, sky wash, the storm front,
 * three ridges drawn from the sound with a loaded brush, mist between them,
 * still water that holds them upside down, rain, reeds and lightning.
 */
export const LAND_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes;                 // CSS pixels
uniform float uK, uNow, uDrift, uBlow, uSeed, uAspect;
uniform float uWind, uRain, uFog, uPress, uStorm, uFront, uLean, uLevel;
uniform float uFlash, uThunder, uAfter;
uniform sampler2D uHills;          // 512 across: far, high, mid, low heights
uniform vec4 uBolt[40]; uniform int uBolts;
uniform float uWaterline, uHover;

float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031+uSeed*.017);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
float fbm(vec2 p){return ns(p)*.5+ns(p*2.03+7.)*.25+ns(p*4.11+19.)*.155+ns(p*8.3+41.)*.095;}

const vec3 INK=vec3(.060,.078,.092);
const vec3 SEAL=vec3(.74,.17,.10);

// the crag of a ridge: rough rock that rides left with the sound that made it
float ridge(int i, float x){
  float fi=float(i);
  vec4 s=texture(uHills,vec2(x,.5));
  float lv=i==0?s.r:i==1?s.g:i==2?s.b:s.a;
  float base=i==0?.53:i==1?.64:i==2?.735:.845;
  float amp=i==0?.15:i==1?.24:i==2?.19:.10;
  // world position: what was printed a moment ago keeps its shape
  float speed=i==0?.35:i==1?.7:i==2?1.:1.4;
  float u=x*uAspect*speed+uDrift*speed*uAspect/12.+fi*17.3;
  float peaks=pow(1.-abs(ns(vec2(u*3.1,fi*5.))*2.-1.),2.2);
  float rough=(fbm(vec2(u*5.,fi*9.))-.5)*.10+(fbm(vec2(u*17.,fi*3.))-.5)*.030+(ns(vec2(u*61.,fi))-.5)*.007;
  return base-amp*lv-peaks*(.035+.11*lv)*(i==3?.3:1.)-rough*(i==3?.45:1.)*(.6+lv*1.4);
}

float bolt(vec2 p){
  float d=9.;
  float w=0.;
  for(int i=0;i<uBolts;i++){
    vec4 s=uBolt[i];
    vec2 a=s.xy*vec2(uAspect,1.), b=s.zw*vec2(uAspect,1.);
    vec2 pa=p-a, ba=b-a;
    float t=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);
    float k=i<14?1.:2.4;
    d=min(d,length(pa-ba*t)*k);
  }
  return d;
}

// everything above the water: paper with ink on it
vec3 land(vec2 q, vec2 p){
  float x=q.x, y=q.y;
  vec2 m=vec2(x*uAspect,y);                    // square units
  // ---- paper and sky ----
  vec3 col=mix(vec3(.905,.892,.845),vec3(.875,.873,.845),smoothstep(0.,.55,y));
  col*=1.-.05*uStorm;
  // high washes, dragged by the wind
  float c=fbm(vec2(m.x*1.6-uBlow*.35,y*7.+fbm(vec2(m.x*3.,y*3.))));
  col=mix(col,vec3(.50,.56,.60),smoothstep(.52,.80,c)*smoothstep(.55,.05,y)*(.22+.5*uWind+.3*uStorm));
  // the sun: a seal stamped on the sky, as big as the sound is loud
  vec2 sun=vec2(uAspect*(uLean>0.?.30:.73),.16);
  float r=.045+.035*uLevel;
  float ds=length(m-sun)-r*(1.+(ns(vec2(atan(m.y-sun.y,m.x-sun.x)*7.,3.))-.5)*.07);
  float grain=.78+.3*ns(p*.35)+.15*ns(p*.09);
  col=mix(col,SEAL*grain+vec3(.06),smoothstep(.004,-.004,ds)*.92*(1.-smoothstep(.2,.7,uStorm)));

  // ---- the front ----
  if(uStorm>.005||uFront>.01){
    float side=uLean>0.?1.-x:x;                // it comes in from the weather side
    float reach=uFront*1.22-side;
    float billow=fbm(vec2(m.x*2.6-uBlow*.5*-uLean,y*4.2))*.55+fbm(vec2(m.x*7.-uBlow*.9*-uLean,y*9.+4.))*.25;
    float body=smoothstep(-.06,.22,reach+billow-.40);
    float high=smoothstep(.62+.12*billow,.12,y+(billow-.4)*.30);
    float dark=body*high*(.20+.80*clamp(uStorm*1.5,0.,1.));
    vec3 cloud=mix(vec3(.35,.40,.45),vec3(.085,.105,.135),smoothstep(.3,.75,billow+.2*(1.-y)));
    col=mix(col,cloud,dark*.93);
    // its leading edge is lit from behind
    col+=vec3(.10,.09,.07)*body*(1.-smoothstep(0.,.12,reach+billow-.40))*high;
    // and drags its rain
    float shaft=ns(vec2(m.x*38.+y*26.*uLean,3.))*ns(vec2(m.x*11.+y*8.*uLean,9.));
    col=mix(col,vec3(.22,.28,.34),body*shaft*uStorm*smoothstep(.25,.5,y)*.75);
  }
  // the flash, and the stroke
  col+=vec3(.62,.62,.55)*uFlash*(1.-y*.7)*.55;
  if(uAfter>.01&&uBolts>0){
    float d=bolt(m);
    col=mix(col,mix(INK,vec3(1.,.97,.9),step(.3,uStorm)),smoothstep(.0030,.0008,d)*uAfter*.85);
    col+=vec3(1.,.86,.55)*exp(-d*55.)*uAfter*.18;
    col=mix(col,vec3(1.,.98,.90),smoothstep(.0045,.0012,d)*clamp(uFlash*1.8,0.,1.));
    col+=vec3(1.,.86,.55)*exp(-d*70.)*uFlash*.7;
  }

  // ---- the ridges, far to near ----
  float speedOf[4]=float[4](.35,.7,1.,1.4);
  for(int i=0;i<4;i++){
    float fi=float(i);
    float top=ridge(i,x);
    float depth=y-top;
    float e=1.2/uRes.y;
    // a brush edge: heavier in places, never even
    float speed=speedOf[i];
    float u=x*uAspect*speed+uDrift*speed*uAspect/12.+fi*17.3;
    float slope=(ridge(i,x+2./uRes.x)-ridge(i,x-2./uRes.x))*uRes.y/4.;
    float dd=depth/sqrt(1.+slope*slope*.6);
    float load=ns(vec2(u*9.,fi))*.7+ns(vec2(u*31.,fi+4.))*.3;
    float thick=(.0018+.0085*load*load)*(i==0?.5:1.)*(1.+uThunder*.6);
    float cover=smoothstep(-e,e,depth);
    if(cover>0.){
      vec3 pigment=i==0?vec3(.45,.54,.60):i==1?vec3(.155,.255,.335):i==2?vec3(.105,.245,.235):vec3(.155,.170,.105);
      // wash: dense under the crest, thinning into the mist below
      float fall=i==3?.20:i==0?.11:.155;
      float pool=fbm(vec2(u*4.+fbm(vec2(u*9.,depth*13.))*.8,depth*11.+fi*3.));
      float dense=exp(-depth/fall*(.8+.7*pool));
      // texture strokes running down the faces
      float warp=fbm(vec2(u*7.,depth*9.))*1.4;
      float stroke=ns(vec2(u*85.+depth*38.*(ns(vec2(u*3.,fi))-.5)*4.+warp*4.,depth*17.));
      float dry=smoothstep(.50,.86,stroke)*smoothstep(.0,.02,depth)*exp(-depth/(fall*.85));
      float dots=smoothstep(.73,.86,ns(vec2(u*55.,depth*62.+fi)))*exp(-depth/.04);
      float ink=clamp(dense*(.55+.7*pool)+dry*.55+dots*.5,0.,1.)*(i==0?.66:1.);
      ink*=.86+.28*ns(p*.45);
      vec3 base=mix(vec3(.860,.862,.828),col,.25);
      vec3 painted=mix(base,pigment,clamp(ink,0.,1.));
      painted=mix(painted,INK,clamp((dry*.6+dots*.6)*dense,0.,.75)*(i==0?.2:1.));
      // each face fades to mist, which hides what's behind
      col=mix(col,painted,cover);
    }
    float edge=smoothstep(thick+e,thick*.25,abs(dd-thick*.45));
    float broken=smoothstep(.20,.55,ns(vec2(u*47.,depth*180.))+load*.5);
    col=mix(col,INK,edge*broken*(i==0?.35:.90));
    col=mix(col,INK,exp(-pow(dd/(thick*3.5),2.))*.14*step(0.,dd));
    col+=vec3(.55,.55,.45)*uFlash*edge*.6;
    // pines on the two near ridges, leaning with the wind
    if(i==2||i==3){
      float cell=i==2?.105:.165;
      float n=floor(u/cell);
      for(int k=-1;k<=1;k++){
        float id=n+float(k);
        if(h(vec2(id,fi*31.))<(i==2?.55:.62)) continue;
        float cu=(id+.2+.6*h(vec2(id,3.+fi)))*cell;
        float tx=(cu-uDrift*speed*uAspect/12.-fi*17.3)/(uAspect*speed);
        float foot=ridge(i,tx)+.008;
        float tall=(i==2?.055:.105)*(.55+.7*h(vec2(id,9.)));
        float up=(foot-y)/tall;
        if(up<-.1||up>1.25) continue;
        float bend=(-uLean*uWind*.55+(h(vec2(id,11.))-.5)*.9+sin(uNow*2.3+id*3.)*.06*uWind)*up*up;
        float crook=sin(up*6.+id)*.07*(1.-up);
        float dx=((x-tx)*uAspect-bend*tall)/tall-crook;
        float trunk=smoothstep(.05,.02,abs(dx)-.018*(1.-up))*step(0.,up)*step(up,.9);
        // flat pads of needles, reaching out to one side and then the other
        float needles=0.;
        for(int j=0;j<5;j++){
          float fj=float(j);
          float hj=h(vec2(id,fj+20.));
          float side=mod(fj,2.)<1.?1.:-1.;
          vec2 at=vec2(side*(.10+.20*hj)*(1.-fj*.17)-uLean*uWind*.08,.36+fj*.165+(hj-.5)*.07);
          if(j==4) at=vec2(0.,1.0);
          vec2 d=vec2(dx-at.x,up-at.y);
          float wide=(.34-.045*fj)*(.7+.6*h(vec2(fj,id)));
          float fray=(ns(vec2(dx*34.+id,up*46.))-.5)*.75;
          float pad=length(vec2(d.x/wide,d.y/(d.y>0.?.085:.035)))+fray;
          needles=max(needles,smoothstep(1.05,.7,pad));
          // the bough that holds it
          float t=clamp(1.-abs(d.x)/max(abs(at.x),.01),0.,1.);
          needles=max(needles,smoothstep(.022,.008,abs(up-at.y+.05*t))*step(min(0.,at.x),dx)*step(dx,max(0.,at.x)));
        }
        col=mix(col,INK*1.1,clamp(max(trunk,needles),0.,1.)*.94);
      }
    }
    // mist lying in the valley in front of this ridge
    float base=i==0?.57:i==1?.68:i==2?.775:.87;
    float band=exp(-pow((y-base-.025*sin(m.x*2.+fi*2.+uBlow*.3))/(.045+.075*uFog),2.));
    float wisp=fbm(vec2(m.x*2.4-uBlow*(.22+.07*fi)+fi*5.,y*9.));
    float fog=band*smoothstep(.30,.72,wisp+uFog*.28)*(.30+.68*uFog);
    vec3 mist=mix(vec3(.90,.895,.865),vec3(.44,.49,.54),uStorm*.75)+vec3(.3)*uFlash;
    col=mix(col,mist,clamp(fog,0.,.97));
  }
  // thick fog takes the whole air
  float air=uFog*uFog*(.35+.4*fbm(vec2(m.x*1.3-uBlow*.2,y*3.)))*smoothstep(.05,.45,y);
  col=mix(col,mix(vec3(.87,.875,.85),vec3(.45,.50,.55),uStorm*.7),clamp(air,0.,.85));
  return col;
}

// streaks of rain at one depth
float rain(vec2 m, float scale, float speed, float seed){
  float slant=-uLean*(uWind*.55+uStorm*.2);
  vec2 g=vec2((m.x-m.y*slant)*scale, m.y*scale*.16-uNow*speed);
  vec2 id=floor(vec2(g.x,g.y+h(vec2(floor(g.x),seed))));
  float fy=fract(g.y+h(vec2(floor(g.x),seed)));
  float fx=fract(g.x)-.5-(h(id+seed)-.5)*.6;
  float on=step(1.-clamp(uRain*uRain*.9+uStorm*.15,0.,.93),h(id+seed*3.));
  return on*smoothstep(.09,.0,abs(fx))*smoothstep(.0,.25,fy)*smoothstep(.75,.45,fy);
}

void main(){
  vec2 q=vec2(uv.x,1.-uv.y);
  vec2 p=q*uRes;
  vec2 m=vec2(q.x*uAspect,q.y);
  vec3 col;
  if(q.y<uWaterline) col=land(q,p);
  else {
    // still water: the hills upside down, broken by wind and raindrops
    float below=q.y-uWaterline;
    float rip=(ns(vec2(m.x*7.-uBlow*1.3,below*190.))-.5)*(.006+.03*uWind)*(.3+below*5.);
    // rings where drops land
    vec2 cell=vec2(m.x*16.,below*46.);
    vec2 id=floor(cell);
    float age=fract(uNow*.9+h(id));
    vec2 d=(fract(cell)-.5-vec2(h(id+2.)-.5,h(id+4.)-.5)*.4)*vec2(1.,1.9);
    float ring=step(1.-uRain*.55,h(id+floor(uNow*.9+h(id))*7.))*exp(-pow((length(d)-age*.55)*14.,2.))*(1.-age);
    vec2 mq=vec2(q.x+rip+ring*.004,uWaterline-below*1.55-rip*.6-.02);
    col=land(mq,p);
    col=mix(col,vec3(.47,.55,.58),.30+below*1.6);
    col=mix(col,vec3(.16,.21,.26),uStorm*.35);
    col+=vec3(.20)*ring;
    float glint=smoothstep(.72,.9,ns(vec2(m.x*13.-uBlow,below*240.)));
    col=mix(col,vec3(.90,.89,.85),glint*.35*(1.-uStorm*.6));
    col=mix(col,INK,smoothstep(.0045,.001,below)*.35*ns(vec2(m.x*21.,3.)));
  }
  // ---- rain in front of everything ----
  float rr=rain(m,95.,2.6,1.)*.55+rain(m,58.,2.1,7.)*.75+rain(m,34.,1.8,13.);
  col=mix(col,mix(vec3(.16,.23,.30),vec3(.83,.86,.88),smoothstep(.25,.6,uStorm)*(1.-smoothstep(.5,.9,q.y))),clamp(rr,0.,1.)*(.34+.2*uStorm));
  // ---- reeds at the near bank, combed by the wind ----
  float lean=-uLean*(uWind*.9+uStorm*.3);
  for(int layer=0;layer<2;layer++){
    float fl=float(layer);
    float cell=.0105+fl*.006;
    float hump=smoothstep(.70,1.,q.x)*.8;   // two banks
    if(hump<.02) continue;
    float base=1.02;
    float up=(base-q.y)/.2;
    if(up<0.||up>1.2) continue;
    for(int k=-6;k<=6;k++){
      float id=floor(m.x/cell)+float(k);
      float hh=h(vec2(id,fl*7.+2.));
      if(hh<.45) continue;
      float tall=(.25+.8*h(vec2(id,fl+5.)))*hump*(.75+.25*uPress);
      if(up>tall) continue;
      float t=up/tall;
      float sway=(lean*(.5+.5*hh)+sin(uNow*(1.5+uWind*4.)+id*1.7)*(.04+.16*uWind))*t*t*tall*.2;
      float dx=m.x-(id+.5+(h(vec2(id,9.))-.5))*cell-sway;
      float w=(1.-t)*.0022+.0003;
      col=mix(col,mix(INK,vec3(.20,.22,.14),fl*.7),smoothstep(w+.001,w-.0004,abs(dx))*.93);
    }
  }
  // the painting stops short of the foot of the scroll
  float bare=smoothstep(.915,.965,q.y+(fbm(vec2(m.x*9.,q.y*30.))-.5)*.07)*smoothstep(.85,.55,q.x);
  col=mix(col,vec3(.893,.880,.832),bare*.96);
  // a break in the cloud where the title is written
  col=mix(col,vec3(.86,.865,.835),smoothstep(1.35,.35,length(p/vec2(390.,104.))+(fbm(m*9.-uBlow*.2)-.5)*.6)*(.25+.6*uStorm));
  // paper shows through everything
  col*=.955+.075*fbm(p*.11)+(.03*(ns(p*.7)-.5));
  float fibre=smoothstep(.86,.95,ns(vec2(p.x*.07+p.y*.02,p.y*.45-p.x*.05)))*.035+smoothstep(.86,.95,ns(vec2(p.x*.45-p.y*.11,p.y*.08+p.x*.04)+9.))*.025;
  col-=fibre;
  // the front's edge under your hand
  if(uHover>0.){
    float side=uLean>0.?1.-q.x:q.x;
    col=mix(col,SEAL,smoothstep(.003,.0,abs(side-uFront)*uAspect)*step(q.y,.55)*step(.5,fract(q.y*34.))*uHover);
  }
  o=vec4(col,1.);
}`;
