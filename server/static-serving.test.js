import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.listen(0, '127.0.0.1', resolve).once('error', reject));
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

test('serves the app and static assets instead of returning Forbidden', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server did not start: ' + output)), 8000);
      child.stdout.on('data', chunk => {
        output += chunk.toString();
        if (output.includes('listening on')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      child.once('error', error => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('exit', code => {
        clearTimeout(timeout);
        reject(new Error('Server exited with code ' + code + ': ' + output));
      });
    });

    const page = await fetch('http://127.0.0.1:' + port + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') || '', /text\/html/);
    const html = await page.text();
    assert.match(html, /<title>Метки<\/title>/);
    assert.match(html, /window\.__metkiModuleReady = false/);
    assert.match(html, /<script src="\/app\.js" defer><\/script>/);
    assert.match(html, /data-tab="chatView"/);
    assert.match(html, /data-tab="profileView"/);

    const stylesheet = await fetch('http://127.0.0.1:' + port + '/styles.css');
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get('content-type') || '', /text\/css/);

    const mapScript = await fetch('http://127.0.0.1:' + port + '/vendor/maplibre-gl.js');
    assert.equal(mapScript.status, 200);
    assert.match(mapScript.headers.get('content-type') || '', /javascript/);
    assert.ok((await mapScript.text()).length > 100000, 'MapLibre bundle must be served locally');

    const mapStyles = await fetch('http://127.0.0.1:' + port + '/vendor/maplibre-gl.css');
    assert.equal(mapStyles.status, 200);
    assert.match(mapStyles.headers.get('content-type') || '', /text\/css/);

    const appScript = await fetch('http://127.0.0.1:' + port + '/app.js');
    assert.equal(appScript.status, 200);
    assert.match(appScript.headers.get('content-type') || '', /javascript/);
  } finally {
    child.kill('SIGTERM');
  }
});
