// Thin multiplayer layer over PeerJS (WebRTC data channels).
// One device hosts the game and runs the simulation; phones join by room
// code and connect straight to the host. No game server is needed - only
// the free public PeerJS broker, to introduce the devices to each other.

const PREFIX = 'touch-def-trainer-';

function peerOptions() {
  // ?peerHost=localhost&peerPort=9000 points at your own PeerJS server.
  const q = new URLSearchParams(location.search);
  if (!q.get('peerHost')) return {};
  return { host: q.get('peerHost'), port: +(q.get('peerPort') || 9000), path: q.get('peerPath') || '/', secure: q.get('peerSecure') === '1' };
}

export function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c = '';
  for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
  return c;
}

// handlers: onOpen(code), onJoin(id), onLeave(id), onMessage(id, msg), onError(text)
export function hostRoom(code, handlers) {
  const conns = new Map();
  let peer;
  function open(c) {
    peer = new Peer(PREFIX + c, peerOptions());
    peer.on('open', () => handlers.onOpen(c));
    peer.on('connection', conn => {
      conn.on('open', () => { conns.set(conn.peer, conn); handlers.onJoin(conn.peer); });
      conn.on('data', msg => handlers.onMessage(conn.peer, msg));
      const gone = () => { if (conns.delete(conn.peer)) handlers.onLeave(conn.peer); };
      conn.on('close', gone); conn.on('error', gone);
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* destroyed */ } });
    peer.on('error', err => {
      if (err.type === 'unavailable-id') { peer.destroy(); open(randomCode()); return; }
      if (err.type === 'peer-unavailable') return;
      handlers.onError('Multiplayer unavailable (' + err.type + '). You can still play solo.');
    });
  }
  open(code);
  return {
    broadcast(msg) { for (const c of conns.values()) if (c.open) c.send(msg); },
    sendTo(id, msg) { const c = conns.get(id); if (c && c.open) c.send(msg); },
    count() { return conns.size; },
  };
}

// handlers: onOpen(), onMessage(msg), onClose(text)
export function joinRoom(code, handlers) {
  const peer = new Peer(peerOptions());
  let conn = null, opened = false;
  const timer = setTimeout(() => { if (!opened) handlers.onClose('Could not reach game ' + code + '. Check the code and that the host screen is open.'); }, 12000);
  peer.on('open', () => {
    conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    conn.on('open', () => { opened = true; clearTimeout(timer); handlers.onOpen(); });
    conn.on('data', msg => handlers.onMessage(msg));
    conn.on('close', () => handlers.onClose('Disconnected from the host.'));
  });
  peer.on('error', err => {
    clearTimeout(timer);
    handlers.onClose(err.type === 'peer-unavailable'
      ? 'No game found with code ' + code + '.'
      : 'Connection problem (' + err.type + ').');
  });
  return {
    send(msg) { if (conn && conn.open) conn.send(msg); },
  };
}
