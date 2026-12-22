// Builds the logo files, favicons, posters and GIFs. Run `npm run brand`. Needs Chrome and ffmpeg.
// Sources: brand/mark*.svg and brand/wordmark.svg. Everything else in brand/ and public/ is generated.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { build, preview } from 'vite';
import { launch, sleep } from './chrome.mjs';

const root = new URL('..', import.meta.url).pathname;
const at = (...p) => join(root, ...p);
const text = (p) => readFile(at(p), 'utf8');
const inner = (svg) => /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)[1];
const C = { page: '#f7f1e8', ink: '#3d3a35', soft: '#69645b', steel: '#c9c0b4', signal: '#007513', night: '#1b1a19', bright: '#0aac23', light: '#f3ece1', mist: '#b6aea3' };
const URL_TEXT = 'github.com/hirawat-ll/open-ring';

const mark = inner(await text('brand/mark.svg')); const markDark = inner(await text('brand/mark-dark.svg'));
const small = inner(await text('brand/mark-small.svg')); const smallDark = inner(await text('brand/mark-small-dark.svg'));
const word = inner(await text('brand/wordmark.svg'));
const font = (await readFile(at('node_modules/@fontsource-variable/familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2'))).toString('base64');

const svg = (box, body, attributes = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${attributes}>${body}</svg>`;
/** Mark and name side by side. The mark's middle lines up with the middle of the lowercase letters. */
const logo = (dark) => svg('0 0 206 64', `<title>open-ring</title>${dark ? markDark : mark}<g color="${dark ? C.light : C.ink}" transform="translate(73.5 40.3) scale(.32)">${word}</g>`);
await writeFile(at('brand/logo.svg'), `${logo(false)}\n`);
await writeFile(at('brand/logo-dark.svg'), `${logo(true)}\n`);
// Browsers with a dark toolbar get the light ring.
await writeFile(at('public/favicon.svg'), `${svg('0 0 64 64', `<style>.d{display:none}@media(prefers-color-scheme:dark){.l{display:none}.d{display:inline}}</style><g class="l">${small}</g><g class="d">${smallDark}</g>`)}\n`);
await writeFile(at('public/site.webmanifest'), `${JSON.stringify({
  name: 'open-ring', short_name: 'open-ring', description: 'Read your smart ring over Bluetooth, in your browser.',
  id: './', start_url: './app/', scope: './', display: 'standalone', background_color: C.page, theme_color: C.page,
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2)}\n`);

const chrome = await launch();
let server;
const work = await mkdtemp(join(tmpdir(), 'open-ring-gif-'));
try {
const css = `@font-face{font-family:F;font-weight:400 700;src:url(data:font/woff2;base64,${font})}*{box-sizing:border-box;margin:0}body{font-family:F,sans-serif;overflow:hidden;position:relative}svg{display:block}.a{position:absolute}`;
async function shoot(html, width, height, { transparent = false, scale = 1 } = {}) {
  const p = await chrome.page({ html: `<!doctype html><style>${css}body{width:${width}px;height:${height}px}</style>${html}`, width, height, scale });
  try { return await p.png({ transparent }); } finally { await p.close(); }
}
const icon = (size, body, { bg = 'transparent', fit = 1 } = {}) =>
  shoot(`<div style="width:${size}px;height:${size}px;background:${bg};display:grid;place-items:center">${svg('0 0 64 64', body, ` width="${size * fit}" height="${size * fit}"`)}</div>`, size, size, { transparent: bg === 'transparent' });

/** An .ico holding PNG images. */
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const o = 6 + i * 16; head[o] = size; head[o + 1] = size;
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(png.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}
await writeFile(at('public/favicon.ico'), ico([{ size: 16, png: await icon(16, small) }, { size: 32, png: await icon(32, small) }, { size: 48, png: await icon(48, mark) }]));
await writeFile(at('public/apple-touch-icon.png'), await icon(180, mark, { bg: C.page, fit: .74 }));
await writeFile(at('public/icon-192.png'), await icon(192, mark, { bg: C.page, fit: .78 }));
await writeFile(at('public/icon-512.png'), await icon(512, mark, { bg: C.page, fit: .78 }));
await writeFile(at('public/icon-maskable-512.png'), await icon(512, mark, { bg: C.page, fit: .58 }));
await writeFile(at('brand/mark.png'), await icon(1024, mark));
await writeFile(at('brand/mark-dark.png'), await icon(1024, markDark));

// The real app, showing its built-in sample data late in the evening so the day is nearly full.
await build({ root, logLevel: 'error' }); // After the icons, so the page includes them.
server = await preview({ root, preview: { port: 5197, strictPort: true }, logLevel: 'error' });
const lateEvening = new Date(2026, 5, 10, 22, 10).getTime();
async function app({ width, height, dark = false, scale = 1 }) {
  const p = await chrome.page({ html: '', width, height, scale, dark });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `{const D=Date;const shift=${lateEvening}-D.now();globalThis.Date=class extends D{constructor(...a){a.length?super(...a):super(D.now()+shift)}static now(){return D.now()+shift}}}` });
  await p.send('Page.navigate', { url: 'http://localhost:5197/app/' });
  for (let i = 0; i < 100 && !await p.evaluate("!!document.querySelector('#dial .shell')").catch(() => false); i++) await sleep(50);
  await p.evaluate('document.fonts.ready.then(()=>1)');
  return p;
}
const peek = await app({ width: 1000, height: 800 });
await peek.evaluate("document.getElementById('sample').click()");
const dial = await peek.evaluate("document.getElementById('dial').innerHTML");
const beats = await peek.evaluate("document.getElementById('big').textContent");
await peek.close();

const wide = (dark, [w, h]) => `<div style="background:${dark ? C.night : C.page};color:${dark ? C.light : C.ink};width:${w}px;height:${h}px;position:relative;overflow:hidden">
  ${svg('0 0 64 64', dark ? markDark : mark, ` class="a" style="width:${h * 1.2}px;right:${-h * .3}px;top:${-h * .1}px"`)}
  <div class="a" style="left:${h * .115}px;top:${h * .125}px;width:${h * .53}px">${logo(dark)}</div>
  <p class="a" style="left:${h * .12}px;bottom:${h * .25}px;width:${h * .96}px;font-size:${h * .102}px;font-weight:600;line-height:1.04;letter-spacing:-.025em">See what your ring actually recorded.</p>
  <p class="a" style="left:${h * .125}px;bottom:${h * .125}px;font-size:${h * .04}px;color:${dark ? C.mist : C.soft}">Reads a smart ring over Bluetooth, in your browser.</p></div>`;
const banner = await shoot(wide(false, [1280, 640]), 1280, 640);
await writeFile(at('brand/banner.png'), banner);
await writeFile(at('public/social.png'), banner); // The picture shown when someone shares a link.
await writeFile(at('brand/banner-dark.png'), await shoot(wide(true, [1280, 640]), 1280, 640));

const small_print = (color) => `<p style="font-size:25px;line-height:1.45;color:${color}">${URL_TEXT}<br>Tested on one ring: aaboRing Plus (SR09).<br>Unofficial, not connected with aabo. Not a medical device.</p>`;
await writeFile(at('brand/poster-ring.png'), await shoot(`<div style="background:${C.page};color:${C.ink};width:1200px;height:1600px;position:relative;overflow:hidden">
  ${svg('0 0 64 64', mark, ' class="a" style="width:1240px;left:200px;top:-120px"')}
  <div class="a" style="left:84px;bottom:88px;width:1030px">
    <p style="font-size:124px;font-weight:650;line-height:.98;letter-spacing:-.035em">See what your ring actually recorded.</p>
    <div style="display:flex;justify-content:space-between;align-items:end;margin-top:52px">${small_print(C.soft)}<div style="width:270px">${logo(false)}</div></div></div></div>`, 1200, 1600));
await writeFile(at('brand/poster-day.png'), await shoot(`<style>.dial{overflow:visible}.shell{fill:none;stroke:#2e2b28}.band{fill:none;stroke:#3d3935}.worn{fill:none;stroke:#e6dccd}.charging{fill:none;stroke:#8d8479;stroke-width:3}.beat{stroke:#e0687a}.hour,.now{stroke:#79716a;stroke-width:1.5}.dial text{fill:#b6aea3;font-size:13px;text-anchor:middle;dominant-baseline:central}</style>
  <div style="background:#1b1a19;color:#f3ece1;width:1200px;height:1600px;position:relative;overflow:hidden">
  <p class="a" style="left:84px;top:84px;width:1000px;font-size:124px;font-weight:650;line-height:.98;letter-spacing:-.035em">One day,<br>drawn as a ring.</p>
  <div class="a" style="left:180px;top:404px;width:840px">${svg('0 0 440 440', dial, ' class="dial"')}<div class="a" style="inset:0;display:grid;place-content:center;text-align:center"><b style="font-size:190px;font-weight:600;line-height:1">${beats}</b><span style="font-size:32px;color:${C.mist}">beats per minute</span></div></div>
  <p class="a" style="left:84px;top:1266px;width:1032px;font-size:28px;color:${C.mist};text-align:center">One bar for each heart rate reading. The pale line shows when the ring was worn. Made-up sample data.</p>
  <div class="a" style="left:84px;right:84px;bottom:88px;display:flex;justify-content:space-between;align-items:end">${small_print(C.mist)}<div style="width:270px">${logo(true)}</div></div></div>`, 1200, 1600));

// GIFs, made side by side
const run = promisify(execFile);
async function gif(name, frames, fps, colors) {
  const dir = join(work, name); await mkdir(dir);
  await Promise.all(frames.map((f, i) => writeFile(join(dir, `${String(i).padStart(4, '0')}.png`), f)));
  await run('ffmpeg', ['-v', 'error', '-y', '-framerate', String(fps), '-i', join(dir, '%04d.png'), '-vf',
    `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', at('brand', name)]);
}
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** The mark seen from straight on (0) to its final tilt (1). Same measurements as mark.svg. */
function turning(t) {
  const a = -26; const rad = (a * Math.PI) / 180; const depth = 14 * t; const rx = 28 - 6 * t;
  const [dx, dy] = [(Math.cos(rad) * depth) / 2, (Math.sin(rad) * depth) / 2]; const [cx, cy] = [31.5, 32.25];
  const e = (x, y, r1, r2, extra) => `<ellipse cx="${x}" cy="${y}" rx="${r1}" ry="${r2}" transform="rotate(${a} ${x} ${y})" ${extra}/>`;
  const front = [cx - dx, cy - dy]; const back = [cx + dx, cy + dy];
  const side = `<rect x="${cx - depth / 2}" y="${cy - 28}" width="${depth}" height="56" transform="rotate(${a} ${cx} ${cy})"/>`;
  return `<defs><mask id="hole"><rect width="64" height="64" fill="#fff"/>${e(...front, rx - 4.5, 23.5, 'fill="#000"')}</mask><mask id="far"><rect width="64" height="64" fill="#fff"/>${e(...back, rx - 4.5, 23.5, 'fill="#000"')}</mask></defs>
  <g mask="url(#hole)" fill="${C.ink}">${e(...front, rx, 28, '')}${e(...back, rx, 28, '')}${side}</g><g mask="url(#far)">${e(...front, rx - 7, 21, `fill="${C.signal}"`)}</g>`;
}
async function logoGif() {
  const p = await chrome.page({ html: `<!doctype html><style>${css}body{background:${C.page}}</style><div id="m" class="a" style="left:60px;top:60px;width:240px"></div><div id="w" class="a" style="left:336px;top:112px;width:400px;color:${C.ink}">${svg('0 -72 411 92', word)}</div>`, width: 800, height: 360 });
  const frames = [];
  const turn = 22;
  const times = [...Array(8).fill(0), ...Array.from({ length: turn }, (_, i) => ease((i + 1) / turn)), ...Array(44).fill(1), ...Array.from({ length: turn }, (_, i) => ease(1 - (i + 1) / turn))];
  let last = null; let shot;
  for (const t of times) {
    if (t !== last) { await p.evaluate(`document.getElementById('m').innerHTML=${JSON.stringify(svg('0 0 64 64', turning(t)))}`); shot = await p.png(); last = t; }
    frames.push(shot);
  }
  await p.close(); await gif('logo.gif', frames, 25, 48);
}
async function demoGif() {
  const [width, height, fps] = [900, 620, 15];
  const p = await app({ width, height });
  // A drawn pointer, because screenshots don't include the real one.
  await p.evaluate(`{const c=document.createElement('div');c.id='pointer';c.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><path d="M4 2v19l5-4.6 3.2 7 3.6-1.7-3.2-6.8h7z" fill="#3d3a35" stroke="#fff" stroke-width="1.6"/></svg>';Object.assign(c.style,{position:'fixed',left:0,top:0,zIndex:9,pointerEvents:'none'});document.body.append(c)}`);
  const frames = []; let [x, y] = [560, 470]; let scroll = 0;
  const put = async () => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await p.evaluate(`document.getElementById('pointer').style.transform='translate(${x - 4}px,${y - 2}px)';window.scrollTo(0,${scroll});new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))`);
    frames.push(await p.png());
  };
  const hold = (seconds) => { for (let i = 0; i < seconds * fps; i++) frames.push(frames.at(-1)); };
  const move = async (seconds, to) => {
    const from = { x, y, scroll }; const n = Math.round(seconds * fps);
    for (let i = 1; i <= n; i++) {
      const k = ease(i / n);
      x = from.x + ((to.x ?? from.x) - from.x) * k; y = from.y + ((to.y ?? from.y) - from.y) * k; scroll = Math.round(from.scroll + ((to.scroll ?? from.scroll) - from.scroll) * k);
      await put();
    }
  };
  const box = (selector) => p.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
  await put(); hold(.9);
  const b = await box('#sample');
  await move(.8, { x: b.x + b.w / 2, y: b.y + b.h / 2 }); hold(.2);
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await put(); hold(1.8);
  const chart = await box('#charts .chart svg');
  await move(1.2, { scroll: chart.y - 150, x: 180, y: 220 }); hold(.5);
  await move(2.6, { x: 760 }); hold(1);
  await move(1, { scroll: 0, x: 560, y: 470 }); hold(1);
  if (p.errors.length) throw new Error(`The page reported errors: ${p.errors.join('; ')}`);
  await p.close(); await gif('demo.gif', frames, fps, 96);
}
await Promise.all([logoGif(), demoGif()]);
} finally {
  await Promise.allSettled([rm(work, { recursive: true, force: true }), chrome.close(), server?.close()]);
}
