import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import { connect, isIP } from 'node:net';
import { networkOf } from './fetcher.js';

const MAX_BYTES = 150 * 1024 * 1024;
const OWN_PORTS = [process.env.PORT ?? 3400, process.env.HOOKS_PORT ?? 3401, process.env.GATE_PORT ?? 3402].map(Number);
const LOOPBACK = /^(127\.|::1$|::ffff:127\.|0\.0\.0\.0$|::$)/;

/**
 * The only way from the browser to the network. Every request passes here, whatever the page does: redirects, frames and
 * sockets included. A pass opens the public internet, and the local network only for the hosts the user wrote.
 */
export function createGate({ port = 0, host = '127.0.0.1', log } = {}) {
  const passes = new Map(); // user -> { password, hosts, left, blocked }
  const passOf = (req) => {
    const [, given] = /^Basic\s+(\S+)$/i.exec(req.headers['proxy-authorization'] ?? '') ?? [];
    const [user, password] = given ? Buffer.from(given, 'base64').toString('utf8').split(':') : [];
    const pass = passes.get(user);
    return pass && pass.password === password ? pass : null;
  };
  /** The checked address itself is what gets connected, so a name cannot change its meaning in between. */
  async function addressFor(pass, hostname, port) {
    const name = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const found = isIP(name) ? [{ address: name }] : await lookup(name, { all: true });
    const { address } = found.find((a) => isIP(a.address) === 4) ?? found[0];
    const where = await networkOf({ hostname: address });
    if ((where === 'local' && !pass.hosts.includes(name)) || (LOOPBACK.test(address) && OWN_PORTS.includes(port))) { pass.blocked.add(name); throw new Error('blocked'); }
    return address;
  }
  const counted = (pass, stream, end) => stream.on('data', (chunk) => { pass.left -= chunk.length; if (pass.left < 0) end(); });

  const server = http.createServer(async (req, res) => {
    const pass = passOf(req);
    if (!pass) return res.writeHead(407, { 'proxy-authenticate': 'Basic realm="agenix"' }).end();
    let url;
    let address;
    try {
      url = new URL(req.url);
      if (url.protocol !== 'http:') throw new Error('protocol');
      address = await addressFor(pass, url.hostname, Number(url.port || 80));
    } catch { return res.writeHead(403).end(); }
    const headers = { ...req.headers, host: url.host };
    for (const h of ['proxy-authorization', 'proxy-connection']) delete headers[h];
    const out = http.request({ host: address, port: url.port || 80, method: req.method, path: url.pathname + url.search, headers, setHost: false }, (back) => {
      res.writeHead(back.statusCode, back.rawHeaders);
      counted(pass, back, () => { back.destroy(); res.destroy(); });
      back.pipe(res);
    });
    out.setTimeout(60_000, () => out.destroy());
    out.on('error', () => { if (res.headersSent) res.destroy(); else res.writeHead(502, { 'x-agenix-gate': 'unreachable' }).end(); });
    res.on('close', () => out.destroy());
    req.pipe(out);
    return undefined;
  });
  server.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy());
    const pass = passOf(req);
    if (!pass) return client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="agenix"\r\nContent-Length: 0\r\n\r\n');
    const [, hostname, to] = /^(.+):(\d+)$/.exec(req.url) ?? [];
    let address;
    try { address = await addressFor(pass, hostname, Number(to)); } catch { return client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'); }
    const remote = connect(Number(to), address, () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); remote.write(head); remote.pipe(client); client.pipe(remote); });
    counted(pass, remote, () => remote.destroy());
    remote.setTimeout(60_000, () => remote.destroy());
    remote.on('error', () => client.destroy());
    remote.on('close', () => client.destroy());
    client.on('close', () => remote.destroy());
    return undefined;
  });
  server.on('clientError', (_, socket) => socket.destroy());

  let ready = null;
  return {
    open: () => (ready ??= new Promise((done, fail) => { server.once('error', (err) => { ready = null; log?.error(err); fail(err); }); server.listen(port, host, () => { server.unref(); done(server.address().port); }); })),
    /** `hosts` are names the user wrote; they may be on the local network. */
    pass(hosts) {
      const username = randomBytes(12).toString('hex');
      const pass = { password: randomBytes(24).toString('hex'), hosts: hosts.map((h) => h.replace(/^\[|\]$/g, '').toLowerCase()), left: MAX_BYTES, blocked: new Set() };
      passes.set(username, pass);
      return { username, password: pass.password, blocked: pass.blocked, end: () => passes.delete(username) };
    },
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
  };
}
