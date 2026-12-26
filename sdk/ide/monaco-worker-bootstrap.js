/* Monaco AMD workers need an HTTP(S) base URL. A data: worker cannot resolve root-relative fetches. */
const baseUrl = new URL('/node_modules/monaco-editor/min/', self.location.origin).href;
self.MonacoEnvironment = { baseUrl };
importScripts(new URL('vs/base/worker/workerMain.js', baseUrl).href);
