const PALETTE = `
vec3 film(float t){t=fract(t)*7.;vec3 P[7]=vec3[7](vec3(.98,.72,.22),vec3(.97,.40,.30),vec3(.90,.22,.56),vec3(.46,.24,.84),vec3(.13,.47,.90),vec3(.09,.74,.64),vec3(.64,.85,.31));int i=int(t)%7;float f=fract(t);return mix(P[i],P[(i+1)%7],f*f*(3.-2.*f));}
vec3 aces(vec3 c){return pow(clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.),vec3(.4545));}`;

export const CRYSTAL_VS = `#version 300 es
layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec3 aInfo;
uniform mat4 uModel,uViewProj,uLight;
out vec3 vW,vN,vL,vInfo;out vec4 vS;
void main(){vec4 w=uModel*vec4(aPos,1.);vW=w.xyz;vN=mat3(uModel)*aNrm;vL=aPos;vInfo=aInfo;vS=uLight*vec4(w.xyz+normalize(vN)*.012,1.);gl_Position=uViewProj*w;}`;

export const CRYSTAL_FS = `#version 300 es
precision highp float;precision highp sampler2DShadow;
in vec3 vW,vN,vL,vInfo;in vec4 vS;out vec4 o;
uniform vec3 uEye,uSun;uniform float uTint,uSteps,uFacets,uTime,uBend,uDim,uSat,uSelected;uniform float uE[6];uniform sampler2DShadow uShadow;
${PALETTE}
void main(){
 vec3 n=normalize(vN);vec3 v=normalize(uEye-vW);float nv=abs(dot(n,v));vec3 r=reflect(-v,n);
 float k=vInfo.x,across=vInfo.y,riser=vInfo.z;
 int q=int(min(uFacets-1.,floor(k*uFacets/(uSteps+1.))));float en=uE[q];
 // thin film: the colour comes round with the angle you see it from
 float th=uTint+k*.072+.34*(1.-nv)+.055*sin(vW.x*2.7+vW.y*1.9)+.045*sin(vW.z*4.1-vW.y*2.)+uTime*.006+uBend*.2+riser*.04;
 vec3 f=film(th);f=mix(vec3(dot(f,vec3(.33)))*vec3(.92,.9,1.05),f,uSat);
 // a studio: one big soft box, a warm strip, a cold rim
 float t=.5+.5*r.y;
 vec3 env=vec3(.035,.032,.06)+vec3(.30,.28,.36)*t*t
  +vec3(2.3,2.15,2.0)*pow(max(0.,dot(r,normalize(vec3(-.45,.72,.52)))),11.)
  +vec3(1.25,.80,.70)*pow(max(0.,dot(r,normalize(vec3(.92,.12,.34)))),8.)
  +vec3(.28,.45,1.05)*pow(max(0.,dot(r,normalize(vec3(-.86,-.24,.45)))),6.)
  +vec3(.55,.35,.75)*pow(max(0.,dot(r,normalize(vec3(.15,-.85,.5)))),5.);
 // lamp with a soft shadow
 vec3 s=vS.xyz/vS.w*.5+.5;float lit=0.;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)lit+=texture(uShadow,vec3(s.xy+vec2(i,j)*(1.4/1024.),s.z-.0022));
 lit/=9.;
 float dif=max(0.,dot(n,uSun));
 // inner corners hold less light; deeper steps less still
 float ao=riser>.5?mix(.95,.34,across):mix(1.,.55,smoothstep(.35,1.,across));
 ao*=1.-.30*k/(uSteps+1.);
 vec3 c=f*(env*.82+vec3(1.,.95,.9)*dif*lit*.62+.07)*ao;
 c+=env*.10*pow(1.-nv,3.)*ao;
 // the crisp lip of every step
 float w=fwidth(across)*1.35;float lip=(1.-smoothstep(0.,w,across))*step(riser,.5);
 c+=mix(f,vec3(1.),.55)*lip*(.22+.55*lit*dif+en*2.6);
 // light from the ringing mode this step belongs to
 float glow=en*en*.75+en*.35;
 c+=(f*f*1.35+f*.25)*glow*(.55+.45*(riser>.5?1.-across:across));
 c+=vec3(1.,.95,.9)*pow(max(0.,en-.55),2.)*.5;
 c*=uDim;
 c+=vec3(1.,.93,1.)*uSelected*lip*1.6;
 float far=exp(-max(0.,length(uEye-vW)-6.6)*.16);
 c=mix(vec3(.010,.008,.020),c,far);
 o=vec4(aces(c*1.28),1.);
}`;

export const DEPTH_VS = `#version 300 es
layout(location=0) in vec3 aPos;uniform mat4 uModel,uLight;void main(){gl_Position=uLight*uModel*vec4(aPos,1.);}`;
export const DEPTH_FS = `#version 300 es
precision mediump float;out vec4 o;void main(){o=vec4(1);}`;

/** The night behind the cluster, and each note's light spilling into it. */
export const BACK_FS = `#version 300 es
precision highp float;in vec2 uv;out vec4 o;
uniform vec2 uRes;uniform float uTime,uLevel,uCrack;uniform vec4 uSpill[8];uniform float uHue[8];
${PALETTE}
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
 vec2 p=(uv*uRes-.5*uRes)/uRes.y;
 float g=exp(-dot(p*vec2(.75,1.25),p)*2.4);
 vec3 c=vec3(.0055,.0042,.0125)+vec3(.022,.012,.042)*g*(1.+uLevel*1.6);
 for(int i=0;i<8;i++){vec2 d=p-uSpill[i].xy;float e=uSpill[i].w;float r=uSpill[i].z;
  c+=film(uHue[i])*(exp(-dot(d,d)/(r*r*2.6))*e*.085+exp(-dot(d,d)/(r*r*14.))*e*.022);}
 // a floor that catches it
 float fl=smoothstep(-.20,-.5,p.y);vec3 m=vec3(0);
 for(int i=0;i<8;i++){vec2 d=(p-vec2(uSpill[i].x,-.43))*vec2(1.,6.);m+=film(uHue[i])*exp(-dot(d,d)*26.)*(uSpill[i].w*.16+.008);}
 c+=m*fl;
 o=vec4(aces(c*1.28)+(h(uv*uRes+fract(uTime))-.5)/170.,1.);
}`;

/** Little four-pointed glints on a struck crystal. */
export const SPARK_VS = `#version 300 es
layout(location=0) in vec4 aSpark;out float vA;void main(){vA=aSpark.w;gl_Position=vec4(aSpark.xy,0.,1.);gl_PointSize=aSpark.z;}`;
export const SPARK_FS = `#version 300 es
precision mediump float;in float vA;out vec4 o;void main(){vec2 p=gl_PointCoord*2.-1.;float s=max(0.,1.-abs(p.x*p.y)*38.)*max(0.,1.-dot(p,p));s+=exp(-dot(p,p)*22.);o=vec4(vec3(1.,.94,1.)*s*vA,1.);}`;
