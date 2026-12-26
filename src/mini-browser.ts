export interface Browsable {
  url(port: number, path?: string): string;
  onPort(f: (port: number) => void): () => void;
  attachPreview(frame: HTMLIFrameElement): () => void;
}
/** A small browser for servers running inside the runtime. It cannot open outside websites. */
export function miniBrowser(host: HTMLElement, rt: Browsable) {
  host.innerHTML = '<div class="mb-bar"><button data-a="back" title="Back" aria-label="Back">←</button><button data-a="forward" title="Forward" aria-label="Forward">→</button><button data-a="reload" title="Reload" aria-label="Reload">↻</button><select data-a="ports" aria-label="Preview port"><option value="">Waiting for a web server…</option></select><input aria-label="Address" spellcheck="false" placeholder="localhost:5173/" /></div><iframe title="Preview" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>';
  const frame = host.querySelector('iframe')!, bar = host.querySelector('input')!, portSelect = host.querySelector('select')!;
  const history: { port: number; path: string }[] = [];
  const ports = new Set<number>();
  const preferred = [5173, 4173, 3000, 8080, 8000, 4200, 4321, 5000];
  let at = -1, selectedPort: number | undefined;
  const show = () => { const e = history[at]; if (!e) return; selectedPort = e.port; portSelect.value = String(e.port); bar.value = `localhost:${e.port}${e.path}`; frame.src = rt.url(e.port, e.path); };
  const navigate = (port: number, path = '/', replace = false) => {
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return;
    const entry = { port, path: path.startsWith('/') ? path : '/' + path };
    if (replace && at >= 0) history[at] = entry;
    else history.splice(++at, history.length, entry);
    show();
  };
  const syncPorts = () => {
    const current = portSelect.value || (selectedPort ? String(selectedPort) : '');
    portSelect.replaceChildren(new Option(ports.size ? 'Choose preview port…' : 'Waiting for a web server…', ''));
    const rank = (port: number) => { const index = preferred.indexOf(port); return index < 0 ? 999 : index; };
    for (const port of [...ports].sort((a, b) => rank(a) - rank(b) || a - b)) {
      const label = preferred.includes(port) ? `localhost:${port} · likely app` : `localhost:${port} · service`;
      portSelect.add(new Option(label, String(port)));
    }
    if (current && ports.has(Number(current))) portSelect.value = current;
  };
  const detach = rt.attachPreview(frame);
  const off = rt.onPort(port => {
    ports.add(port); syncPorts();
    const active = history[at]?.port;
    if (active === port) show();
    else if (preferred.includes(port)) navigate(port);
    else if (at < 0 && !selectedPort) {
      bar.placeholder = `${ports.size} service port(s) active · choose the app port`;
    }
  });
  portSelect.onchange = () => { const port = Number(portSelect.value); if (ports.has(port)) navigate(port); };
  bar.onkeydown = e => {
    if (e.key !== 'Enter') return;
    const m = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1)?:?(\d+)(\/.*)?$/.exec(bar.value.trim());
    if (m) navigate(Number(m[1]), m[2] ?? '/'); else bar.value = 'Use localhost:<port>/<path> for a runtime preview';
  };
  host.querySelectorAll('button').forEach(b => b.onclick = () => {
    if (b.dataset.a === 'back' && at > 0) at--;
    else if (b.dataset.a === 'forward' && at < history.length - 1) at++;
    else if (b.dataset.a === 'reload' && at >= 0) { const entry = history[at]!; frame.src = rt.url(entry.port, entry.path); }
    show();
  });
  syncPorts();
  return { navigate, ports, destroy() { off(); detach(); host.innerHTML = ''; } };
}
