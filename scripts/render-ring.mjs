// Renders the ring pictures on the landing page with a small path tracer in WebGL. Run `npm run render`. Needs Chrome, a GPU and cwebp.
// The ring is an invented, generic shape. It is not a model of any maker's product. Pass scene names to render only those.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { launch } from './chrome.mjs';

const out = new URL('../src/images/', import.meta.url).pathname;
const draft = process.argv.includes('--draft');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));

// Colours are linear light. `look` is where the camera points, `turn` spins the ring, `lit` is the strength of its sensor lights.
const sand = [.84, .72, .60];
const SCENES = {
  hero: { size: [2000, 1125], eye: [0, .62, 7.2], look: [-1.42, -.02, 0], fov: .235, turn: -.62, lean: .0, metal: [.62, .59, .55], rough: .2, ground: sand, light: .61, lit: 1.1 },
  'hero-tall': { size: [900, 1800], eye: [0, .62, 7.2], look: [0, 1.2, 0], fov: .42, turn: -.62, lean: 0, metal: [.62, .59, .55], rough: .2, ground: sand, light: .61, lit: 1.1 },
  aabo: { size: [900, 1180], eye: [0, .75, 7], look: [0, -.08, 0], fov: .262, turn: -.72, lean: 0, metal: [.13, .13, .135], rough: .24, ground: [.36, .135, .07], light: .6, lit: 2.4 },
  boat: { size: [900, 1180], eye: [0, .75, 7], look: [0, -.08, 0], fov: .262, turn: .55, lean: 0, metal: [.60, .60, .61], rough: .26, ground: [.15, .175, .10], light: .56, lit: 0 },
  ultrahuman: { size: [900, 1180], eye: [0, .75, 7], look: [0, -.08, 0], fov: .262, turn: -.36, lean: 0, metal: [.72, .50, .30], rough: .22, ground: [.10, .125, .17], light: .56, lit: 0 },
  night: { size: [2000, 1000], eye: [0, .55, 6.4], look: [-1.25, .0, 0], fov: .24, turn: -.78, lean: 0, metal: [.30, .29, .28], rough: .2, ground: [.055, .05, .046], light: .24, lit: 2.6 },
};

const FRAG = `#version 300 es
precision highp float; precision highp int;
uniform vec2 size; uniform int frame; uniform vec3 eye, look, metal, ground; uniform float fov, turn, lean, rough, light, lit; uniform sampler2D before;
out vec4 result;
uint seed; float rnd(){ seed = seed*747796405u+2891336453u; uint w=((seed>>((seed>>28u)+4u))^seed)*277803737u; return float((w>>22u)^w)/4294967296.; }
const float PAPER=1.62; const float R=1., T=.085, W=.34, FLOOR=-(R+T);
mat3 M;
// Cross-section: a rounded, slightly domed bar swept round the axis.
float ring(vec3 p){ vec3 q=M*p; vec2 s=vec2(length(q.yz)-R, q.x); s.x-=-.05*(s.y*s.y)/(W*W)*step(0.,s.x); vec2 d=abs(s)-vec2(T,W)+.055; return length(max(d,0.))+min(max(d.x,d.y),0.)-.055; }
vec3 normal(vec3 p){ vec2 e=vec2(1.,-1.)*.0007; return normalize(e.xyy*ring(p+e.xyy)+e.yyx*ring(p+e.yyx)+e.yxy*ring(p+e.yxy)+e.xxx*ring(p+e.xxx)); }
float hit(vec3 o, vec3 d){ float b=dot(o,d), c=dot(o,o)-1.42, h=b*b-c; if(h<0.) return -1.; h=sqrt(h); float t=max(-b-h,0.), end=-b+h; if(end<0.) return -1.;
  for(int i=0;i<140;i++){ float s=ring(o+d*t); if(s<.00025) return t; t+=s*.92; if(t>end) return -1.; } return -1.; }
float soft(float a,float b,float x){ return smoothstep(a,b,x); }
// A photographer's room: a big window-like light, a thin strip, and a dim warm surround.
vec3 room(vec3 d){
  vec3 c=mix(vec3(.30,.27,.24),vec3(.62,.60,.58),soft(-.2,1.,d.y));
  vec3 k=normalize(vec3(-.75,.85,.55)), u=normalize(cross(k,vec3(0,1,0))), v=cross(u,k); float z=dot(d,k);
  if(z>0.){ vec2 q=vec2(dot(d,u),dot(d,v))/z; c+=vec3(1.,.95,.87)*7.5*(1.-soft(.42,.5,abs(q.x)))*(1.-soft(.52,.6,abs(q.y))); }
  k=normalize(vec3(.95,.28,.1)); u=normalize(cross(k,vec3(0,1,0))); v=cross(u,k); z=dot(d,k);
  if(z>0.){ vec2 q=vec2(dot(d,u),dot(d,v))/z; c+=vec3(.86,.93,1.)*3.4*(1.-soft(.1,.16,abs(q.x)))*(1.-soft(.7,.8,abs(q.y))); }
  return c*light; }
vec3 around(vec3 n, float a, float b){ vec3 u=normalize(abs(n.y)<.99?cross(n,vec3(0,1,0)):vec3(1,0,0)), v=cross(n,u); float r=sqrt(1.-b*b); return normalize(u*r*cos(a)+v*r*sin(a)+n*b); }
vec3 trace(vec3 o, vec3 d){
  vec3 c=vec3(0), f=vec3(1);
  for(int b=0;b<7;b++){
    float t=hit(o,d), g=d.y<-1e-4?(FLOOR-o.y)/d.y:-1.;
    if(t<0. && (g<0.||g>60.)) { // Past the paper there is only more paper, curving up.
      if(b==0||d.y<.0) { c+=f*ground*light*PAPER; break; } c+=f*room(d); break; }
    if(t>0. && (g<0.||t<g)){
      vec3 p=o+d*t, n=normal(p), q=M*p; float r=length(q.yz); float a=atan(q.z,-q.y);
      bool inside=r<R-T*.55 && abs(q.x)<W*.80;
      if(inside){
        // Dark resin, with three small sensor windows along the lower inside.
        float gl=0.; vec3 tint=vec3(.0);
        for(int i=-1;i<=1;i++){ vec2 s=vec2((a-float(i)*.34)*R,q.x); vec2 e=abs(s)-vec2(i==0?.075:.055,.10)+.03; float m=length(max(e,0.))+min(max(e.x,e.y),0.)-.03; gl=max(gl,1.-soft(-.022,.006,m)); }
        c+=f*vec3(.02,1.,.16)*gl*lit*1.5;
        float fr=.04+.96*pow(1.-max(dot(-d,n),0.),5.);
        if(rnd()<max(fr,.12)){ f*=fr/max(fr,.12); vec3 h=around(n,6.2832*rnd(),sqrt((1.-rnd())/(1.))*.0+cos(.10*sqrt(rnd()))); d=reflect(d,h); }
        else { f*=vec3(.020,.022,.021)*(1.-fr)/(1.-max(fr,.12)); d=around(n,6.2832*rnd(),sqrt(rnd())); }
      } else {
        // Metal, brushed round the band: rougher across than along.
        float u=rnd(), al=rough*rough; float ct=sqrt((1.-u)/(1.+(al*al-1.)*u)); vec3 h=around(n,6.2832*rnd(),ct);
        vec3 ax=vec3(1,0,0)*M; h=normalize(h+ax*(rnd()-.5)*rough*.55);
        float cs=max(dot(-d,h),0.); f*=metal+(1.-metal)*pow(1.-cs,5.); d=reflect(d,h); if(dot(d,n)<=0.) break;
      }
      o=p+n*.0018;
    } else {
      vec3 p=o+d*g; float far=soft(1.5,17.,length(p.xz)); // Lift the far paper toward an even tone, like a curved backdrop.
      if(b==0 && rnd()<far){ c+=f*ground*light*PAPER; break; }
      f*=ground; d=around(vec3(0,1,0),6.2832*rnd(),sqrt(rnd())); o=p+vec3(0,.0015,0);
    }
    if(b>2){ float k=max(f.x,max(f.y,f.z)); if(rnd()>k) break; f/=k; }
  }
  return min(c,vec3(9.)); }
void main(){
  ivec2 at=ivec2(gl_FragCoord.xy); seed=uint(at.x)*1973u+uint(at.y)*9277u+uint(frame)*26699u+1u; rnd(); rnd();
  float a=turn,b=lean; M=mat3(cos(a),0,sin(a), 0,1,0, -sin(a),0,cos(a)); M=mat3(1,0,0,0,cos(b),-sin(b),0,sin(b),cos(b))*M;
  vec3 w=normalize(look-eye), u=normalize(cross(w,vec3(0,1,0))), v=cross(u,w), s=vec3(0);
  for(int i=0;i<4;i++){ vec2 j=(gl_FragCoord.xy+vec2(rnd(),rnd())-.5*size)/size.y; s+=trace(eye,normalize(w+(u*j.x+v*j.y)*fov*2.)); }
  result=vec4(s,4.)+texelFetch(before,at,0); }`;
const SHOW = `#version 300 es
precision highp float; uniform sampler2D before; out vec4 result;
void main(){ vec4 s=texelFetch(before,ivec2(gl_FragCoord.xy),0); vec3 c=s.rgb/s.a; c=c*(1.+c*.09)/(1.+c*.42)*1.36; c=mix(12.92*c,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c));
  float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5; result=vec4(c+n/255.,1.); }`;

/** Runs in the page. */
async function draw(scene, FRAG, SHOW, passes) {
  const [w, h] = scene.size; const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true }); gl.getExtension('EXT_color_buffer_float');
  const program = (source) => {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID%2*4-1,gl_VertexID/2*4-1);gl_Position=vec4(p,0,1);}'], [gl.FRAGMENT_SHADER, source]]) {
      const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Link: ${gl.getProgramInfoLog(p)}`);
    return p;
  };
  const buffers = [0, 1].map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f }; });
  const p = program(FRAG); gl.useProgram(p); gl.viewport(0, 0, w, h);
  for (const [k, v] of Object.entries(scene)) { const at = gl.getUniformLocation(p, k); if (Array.isArray(v)) gl[`uniform${v.length}f`](at, ...v); else gl.uniform1f(at, v); }
  const pixel = new Uint8Array(4);
  for (let i = 0; i < passes; i++) {
    gl.uniform1i(gl.getUniformLocation(p, 'frame'), i); gl.bindTexture(gl.TEXTURE_2D, buffers[i % 2].t); gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[(i + 1) % 2].f);
    // In strips, so that the GPU stays free for everything else.
    gl.enable(gl.SCISSOR_TEST);
    for (let y = 0; y < h; y += 256) { gl.scissor(0, y, w, 256); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish(); }
    gl.disable(gl.SCISSOR_TEST);
    if (i % 4 === 3) { gl.finish(); await new Promise((r) => setTimeout(r)); }
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(program(SHOW)); gl.bindTexture(gl.TEXTURE_2D, buffers[passes % 2].t); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const wrong = gl.getError(); if (wrong) throw new Error(`WebGL error ${wrong}, buffer ${gl.isContextLost()}`);
  return canvas.toDataURL('image/png').split(',')[1];
}

await mkdir(out, { recursive: true });
const work = await mkdtemp(join(tmpdir(), 'open-ring-render-')); const chrome = await launch(); const run = promisify(execFile);
try {
  // One at a time: they share one GPU.
  for (const [name, scene] of Object.entries(SCENES)) {
    if (only.length && !only.includes(name)) continue;
    const began = Date.now(); const s = draft ? { ...scene, size: scene.size.map((n) => Math.round(n / 3)) } : scene;
    const page = await chrome.page({ html: '', width: 200, height: 200 });
    const data = await page.evaluate(`(${draw})(${JSON.stringify(s)},${JSON.stringify(FRAG)},${JSON.stringify(SHOW)},${draft ? 40 : 180})`);
    await page.close(); await writeFile(join(work, `${name}.png`), Buffer.from(data, 'base64'));
    await run('cwebp', ['-quiet', '-q', '84', '-m', '6', join(work, `${name}.png`), '-o', join(draft ? tmpdir() : out, `${name}.webp`)]);
    if (draft) await run('cp', [join(work, `${name}.png`), join(tmpdir(), `open-ring-${name}.png`)]);
    console.log(name, `${((Date.now() - began) / 1000).toFixed(1)} s`);
  }
} finally { await Promise.allSettled([rm(work, { recursive: true, force: true }), chrome.close()]); }
