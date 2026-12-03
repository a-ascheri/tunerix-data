// ============================================================
// Tunerix · servidor estático para probar la TV en local
// ------------------------------------------------------------
// Sin dependencias: solo Node.js. Lo levanta dev.ps1, que antes
// arma tizen\build con el mismo contenido que el .wgt.
//
// Uso: node dev-server.js <carpeta> [puerto]
// ============================================================
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[2] || '.');
const port = Number(process.argv[3] || 8085);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch (e) {
    send(res, 400, 'URL inválida');
    return;
  }
  if (pathname === '/') pathname = '/index.html';

  const file = path.resolve(root, '.' + pathname);
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    send(res, 403, 'Prohibido');
    return;
  }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      send(res, 404, 'No encontrado: ' + pathname);
      return;
    }
    const type = types[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
}).listen(port, '127.0.0.1', () => {
  console.log('');
  console.log('  Tunerix TV en local');
  console.log('  ' + 'http://127.0.0.1:' + port + '/');
  console.log('  Carpeta: ' + root);
  console.log('  (Ctrl+C para cortar)');
  console.log('');
});
