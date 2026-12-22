// Drives a headless Chrome over its debugging protocol. No dependencies: needs Node 22+ and Chrome.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch() {
  const dir = await mkdtemp(join(tmpdir(), 'open-ring-chrome-'));
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run',
    '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', '--allow-file-access-from-files', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let text = '';
    child.stderr.on('data', (d) => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) resolve(m[0]); });
    child.on('error', reject);
    child.on('exit', () => reject(new Error(`Chrome stopped: ${text.slice(-400)}`)));
  });
  const ws = new WebSocket(address);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const waiting = new Map(); const listeners = new Set(); let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) { for (const l of listeners) l(m); return; }
    const w = waiting.get(m.id); waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  /** Opens a page at a fixed size. `scale` 2 gives twice the pixels. */
  async function page({ url, html, width, height, scale = 1, dark = false }) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    const errors = [];
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
    });
    await s('Page.enable'); await s('Runtime.enable'); await s('Log.enable');
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    const evaluate = async (expression) => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    if (url) {
      const loaded = new Promise((r) => { const l = (m) => { if (m.sessionId === sessionId && m.method === 'Page.loadEventFired') { listeners.delete(l); r(); } }; listeners.add(l); });
      await s('Page.navigate', { url }); await loaded;
    } else {
      const { frameTree } = await s('Page.getFrameTree');
      await s('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
    }
    await evaluate('Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => 0))]).then(() => 1)');
    return {
      errors, evaluate, send: s,
      async png({ transparent = false } = {}) {
        await s('Emulation.setDefaultBackgroundColorOverride', transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
        return Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64');
      },
      close: () => send('Target.closeTarget', { targetId }),
    };
  }
  async function close() {
    const gone = new Promise((r) => child.once('exit', r));
    await send('Browser.close').catch(() => {}); await gone;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  return { page, close };
}
