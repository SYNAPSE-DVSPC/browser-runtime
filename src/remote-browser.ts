/** A view of a real server-side Chromium (server/browser-server.mjs): tabs, navigation, input, dialogs, files. */
import { DevLog, devPanel, browserTools } from './devtools.js';

export function remoteBrowser(host: HTMLElement, { url, token, onStatus }: { url: string; token: string; onStatus?: (status: string) => void }) {
  host.innerHTML = '<div class="rb-tabs"></div><div class="mb-bar"><button data-a="back">←</button><button data-a="forward">→</button><button data-a="reload">↻</button><input aria-label="Address" spellcheck="false" placeholder="example.com"><button class="rb-dev">DevTools</button></div><div class="rb-view" style="flex:1;min-height:0;overflow:hidden"><canvas tabindex="0" style="display:block;outline:none"></canvas></div><div class="rb-panel" hidden style="height:40%;flex-direction:column"></div>';
  const tabs = host.querySelector<HTMLElement>('.rb-tabs')!, view = host.querySelector<HTMLElement>('.rb-view')!;
  const bar = host.querySelector('input')!, canvas = host.querySelector('canvas')!, draw = canvas.getContext('2d')!;
  const ws = new WebSocket(url), img = new Image();
  onStatus?.('Connecting to Browser service…');
  let disconnected = false, rejectReady: (e: Error) => void = () => {};
  const send = (m: object) => { if (ws.readyState !== WebSocket.OPEN) return false; ws.send(JSON.stringify(m)); return true; };
  const resize = () => send({ type: 'resize', width: view.clientWidth || 800, height: view.clientHeight || 600 });
  const observer = new ResizeObserver(resize);
  observer.observe(view);
  const ready = new Promise<void>((resolve, reject) => {
    rejectReady = reject;
    ws.addEventListener('open', () => { onStatus?.('Authenticating…'); send({ token }); }, { once: true });
    ws.addEventListener('error', () => { onStatus?.('Connection failed'); reject(new Error('remote browser connection failed')); }, { once: true });
    ws.addEventListener('close', e => { onStatus?.('Disconnected'); reject(new Error('remote browser disconnected: ' + (e.reason || e.code))); }, { once: true });
  });
  ws.onclose = e => { disconnected = true; onStatus?.('Disconnected'); bar.value = 'Disconnected: ' + (e.reason || e.code);
    for (const [id, item] of pending) { clearTimeout(item.timer); item.no(new Error('remote browser disconnected')); pending.delete(id); }
    rejectReady(new Error('remote browser disconnected'));
  };
  img.onload = () => { if (canvas.width !== img.width || canvas.height !== img.height) { canvas.width = img.width; canvas.height = img.height; } draw.drawImage(img, 0, 0); };
  const button = (text: string, onclick: () => void) => Object.assign(document.createElement('button'), { textContent: text, onclick });
  const base64 = (f: File) => new Promise<string>(ok => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1]!); r.readAsDataURL(f); });
  const log = new DevLog(), pending = new Map<number, { ok(v: any): void; no(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  let nextId = 0;
  let authenticatedResolve: () => void = () => {};
  const authenticated = new Promise<void>((ok, no) => { authenticatedResolve = ok; ready.catch(no); });
  const command = async (cmd: string, args?: object): Promise<any> => {
    await authenticated;
    if (disconnected) throw new Error('remote browser is disconnected');
    return new Promise((ok, no) => {
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); no(new Error(`remote browser command ${cmd} timed out`)); }, 30_000);
      pending.set(id, { ok, no, timer });
      try { if (!send({ type: 'devtools', id, cmd, args })) throw new Error('remote browser is disconnected'); } catch (e) { clearTimeout(timer); pending.delete(id); no(e instanceof Error ? e : new Error(String(e))); }
    });
  };
  const panel = host.querySelector<HTMLElement>('.rb-panel')!;
  devPanel(panel, log, code => command('evaluate', { expression: code }));
  host.querySelector<HTMLElement>('.rb-dev')!.onclick = () => { panel.hidden = !panel.hidden; panel.style.display = panel.hidden ? 'none' : 'flex'; };
  ws.onmessage = ({ data }) => {
    let m: any; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.type === 'authenticated') { authenticatedResolve(); onStatus?.('Connected · authenticated'); resize(); return; }
    if (m.type === 'error' && !pending.size) { bar.value = String(m.message ?? 'Remote browser error'); return; }
    if (m.type === 'log') log.add(m.entry.source, m.entry.level, m.entry.text, m.entry.at);
    else if (m.type === 'result') { const p = pending.get(m.id); if (p) { clearTimeout(p.timer); pending.delete(m.id); if (m.error) p.no(new Error(m.error)); else p.ok(m.value); } }
    else if (m.type === 'frame') img.src = 'data:image/jpeg;base64,' + m.data;
    else if (m.type === 'tabs') {
      tabs.replaceChildren(...m.tabs.flatMap((t: any) => [
        Object.assign(button(t.title || t.url, () => send({ type: 'tab', id: t.id })), { className: t.active ? 'on' : '' }),
        button('×', () => send({ type: 'closetab', id: t.id })),
      ]), button('+', () => send({ type: 'newtab' })));
      const current = m.tabs.find((t: any) => t.active);
      if (current && document.activeElement !== bar) bar.value = current.url;
    } else if (m.type === 'dialog') {
      let value: string | null = null;
      const accept = m.kind === 'alert' ? (alert(m.message), true) : m.kind === 'prompt' ? (value = prompt(m.message, m.value)) !== null : confirm(m.message);
      send({ type: 'dialog', accept, value: value ?? undefined });
    } else if (m.type === 'filechooser') {
      const input = Object.assign(document.createElement('input'), { type: 'file', multiple: m.multiple });
      input.onchange = async () => send({ type: 'files', files: await Promise.all(Array.from(input.files!).map(async f => ({ name: f.name, type: f.type, data: await base64(f) }))) });
      input.click();
    } else if (m.type === 'download') Object.assign(document.createElement('a'), { href: 'data:application/octet-stream;base64,' + m.data, download: m.name }).click();
    else if (m.type === 'error') bar.value = m.message;
  };
  const mouse = (action: string) => (e: MouseEvent) => {
    if (action === 'down') canvas.focus();
    send({ type: 'mouse', action, x: e.offsetX, y: e.offsetY, button: ['left', 'middle', 'right'][e.button] ?? 'left' });
  };
  let moved = 0;
  canvas.onmousedown = mouse('down');
  canvas.onmouseup = mouse('up');
  canvas.onmousemove = e => { if (e.timeStamp - moved > 40) { moved = e.timeStamp; mouse('move')(e); } };
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.onwheel = e => { e.preventDefault(); send({ type: 'wheel', dx: e.deltaX, dy: e.deltaY }); };
  canvas.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return;
    e.preventDefault();
    if (['Control', 'Shift', 'Alt', 'Meta', 'Dead'].includes(e.key)) return;
    const mods = (e.ctrlKey || e.metaKey ? 'Control+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey && e.key.length > 1 ? 'Shift+' : '');
    send({ type: 'key', key: e.key, mods });
  };
  canvas.addEventListener('paste', e => send({ type: 'paste', text: e.clipboardData?.getData('text') ?? '' }));
  bar.onkeydown = e => { if (e.key === 'Enter') { send({ type: 'navigate', url: bar.value.trim() }); bar.blur(); } };
  host.querySelectorAll<HTMLButtonElement>('[data-a]').forEach(b => b.onclick = () => send({ type: b.dataset.a }));
  return { log, command, tools: browserTools(command), navigate: (to: string) => send({ type: 'navigate', url: to }), close() { disconnected = true; observer.disconnect(); for (const [id, p] of pending) { clearTimeout(p.timer); p.no(new Error('remote browser closed')); pending.delete(id); } rejectReady(new Error('remote browser closed')); ws.close(); host.innerHTML = ''; } };
}
