const http = require('http');
const js = require('bundler').bundle('./client.tsx');
http.createServer((req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'text/javascript'); return res.end(js); }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><div id="root"></div><script src="bundle.js"></script>');
}).listen(3000, () => console.log('ready on 3000'));
