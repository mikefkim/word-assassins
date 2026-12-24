import { DurableObject } from 'cloudflare:workers';
import * as G from './game.js';
import { roomCode } from './random.js';

const EMPTY_KEEP = 36e5, HOST_AWAY = 12e4;

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/api/rooms' && req.method === 'POST') {
      for (let i = 0; i < 10; i++) {
        const code = roomCode();
        if (await env.ROOMS.getByName(code).create()) return Response.json({ code });
      }
      return Response.json({ error: 'No free room code. Try again.' }, { status: 503 });
    }
    const m = pathname.match(/^\/api\/rooms\/([BCDFGHJKLMNPQRSTVWXZ]{5})$/);
    if (m && req.headers.get('Upgrade') === 'websocket') return env.ROOMS.getByName(m[1]).fetch(req);
    return new Response('Not found', { status: 404 });
  },
};

// One room. Each socket is a device: a player's own phone (it carries their id), a shared computer (`table`, which any
// player without their own phone can use), or a visitor who hasn't joined.
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.g = await ctx.storage.get('game') ?? null; });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async create() {
    if (this.g) return false;
    this.g = G.newGame();
    this.save();
    return true;
  }

  save() {
    this.ctx.storage.put('game', this.g);
    // A room with players is kept for as long as they like. Only an empty one is cleared away.
    if (this.g.players.length) this.ctx.storage.deleteAlarm();
    else this.ctx.storage.setAlarm(Date.now() + EMPTY_KEEP);
  }

  // The room is still empty after an hour: forget it.
  async alarm() {
    if (this.g?.players.length) return;
    for (const ws of this.ctx.getWebSockets()) ws.close(4404, 'Room closed');
    this.g = null;
    await this.ctx.storage.deleteAll();
  }

  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    if (!this.g) { server.accept(); server.close(4404, 'No such room'); }
    else if (this.ctx.getWebSockets().length >= 300) { server.accept(); server.close(4429, 'Room is busy'); }
    else { this.ctx.acceptWebSocket(server); this.bind(server, []); }
    return new Response(null, { status: 101, webSocket: client });
  }

  bind(ws, ids, table = false) { ws.serializeAttachment({ ids, table, since: Date.now() }); }
  isTable(ws) { return !!ws.deserializeAttachment()?.table; }
  seats(ws) { return this.isTable(ws) ? this.g.players.filter(p => p.shared).map(p => p.id) : ws.deserializeAttachment()?.ids ?? []; }
  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }

  // When the host was last heard from, or null while they are connected.
  hostAway(except) {
    let last = this.g.hostGone ?? 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || !this.seats(ws).includes(this.g.host)) continue;
      const heard = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, ws.deserializeAttachment().since);
      if (Date.now() - heard < 75e3) return null;
      last = Math.max(last, heard);
    }
    return last || null;
  }

  show(ws) {
    const ids = this.seats(ws);
    if (ids.length || this.isTable(ws)) this.send(ws, { t: 'state', table: this.isTable(ws), now: Date.now(), hostAway: this.hostAway(), ...G.viewFor(this.g, ids) });
    else this.send(ws, {
      t: 'door', phase: this.g.phase, count: this.g.players.length,
      host: this.g.players.find(p => p.id === this.g.host)?.name ?? null,
      open: this.g.players.filter(G.isOpen).map(p => ({ id: p.id, name: p.name })),
    });
  }
  commit() { this.save(); for (const ws of this.ctx.getWebSockets()) this.show(ws); }

  // Sign a player out of their own phone.
  unseat(id, why) {
    for (const ws of this.ctx.getWebSockets()) {
      if (!this.isTable(ws) && this.seats(ws).includes(id)) { this.bind(ws, []); this.send(ws, { t: 'unseated', ids: [id], why }); }
    }
  }

  webSocketMessage(ws, data) {
    if (!this.g || typeof data !== 'string' || data.length > 2000) return ws.close(4400, 'Bad message');
    let m;
    try { m = JSON.parse(data); } catch { return ws.close(4400, 'Bad message'); }
    try { this.handle(ws, m ?? {}); }
    catch (e) {
      if (!(e instanceof G.Refused)) throw e;
      this.send(ws, { t: 'error', msg: e.message });
      this.show(ws);
    }
  }

  handle(ws, m) {
    const g = this.g, now = Date.now(), ids = this.seats(ws);
    const own = p => { this.bind(ws, [p.id]); this.send(ws, { t: 'you', id: p.id, token: p.token }); this.commit(); };
    const table = () => { this.bind(ws, [], true); this.send(ws, { t: 'table' }); if (this.seats(ws).includes(g.host)) g.hostGone = null; this.commit(); };
    switch (m.t) {
      case 'table': return this.isTable(ws) || ids.length ? this.show(ws) : table();
      case 'resume': {
        const s = Array.isArray(m.seats) ? m.seats.slice(0, G.MAX) : [];
        const mine = g.players.filter(p => p.token && s.some(x => x?.id === p.id && x.token === p.token));
        // Several seats on one device come from an older version of the page: make it a shared computer.
        if (mine.length > 1) { mine.forEach(G.share); return table(); }
        if (!mine.length) { this.send(ws, { t: 'unseated' }); return this.show(ws); }
        this.bind(ws, [mine[0].id]);
        if (mine[0].id === g.host && g.hostGone) { g.hostGone = null; return this.commit(); }
        return this.show(ws);
      }
      case 'join': {
        if (this.isTable(ws)) { G.share(G.join(g, m.name, m.seat)); return this.commit(); }
        const first = g.players.find(p => p.id === ids[0]);
        if (!first) return own(G.join(g, m.name, m.seat));
        // A second person on someone's device turns it into a shared computer, for both of them.
        const p = G.join(g, m.name, m.seat);
        this.bind(ws, []); this.unseat(first.id);
        G.share(first); G.share(p);
        return table();
      }
      case 'claim': {
        if (!this.isTable(ws) && ids.length) throw new G.Refused('Someone is already playing on this device.');
        const p = G.claimMove(g, m.pass);
        this.unseat(p.id, `${p.name} is now playing on another device.`);
        return own(p);
      }
    }
    if (!ids.length) return this.show(ws);

    // Which of the players who can use this device is acting.
    const as = () => { if (!ids.includes(m.as)) throw new G.Refused('That player isn’t on this device.'); return m.as; };
    const host = () => { if (!ids.includes(g.host)) throw new G.Refused('Only the host can do that.'); };
    // Stops a stale or repeated tap from acting on a game that has moved on.
    const current = n => { if (m.round !== g.round || n !== g.hist.length) throw new G.Refused('The game just changed. Take another look.'); };
    switch (m.t) {
      case 'look': {
        const id = as();
        if (!G.canLook(g, id)) throw new G.Refused('You have no assignment right now.');
        // Anyone could tap the name on a shared computer, so there an envelope opens once and shuts on all of them.
        const table = this.isTable(ws);
        if (table && !G.isFresh(g, id)) throw new G.Refused('That envelope has already been opened.');
        this.send(ws, { t: 'assignment', id, ver: g.ver[id], target: g.players.find(p => p.id === g.asg[id].t).name, word: g.asg[id].w });
        if (!table) return;
        g.seen[id] = g.ver[id]; break;
      }
      case 'accept': {
        const id = as();
        if (!G.canLook(g, id) || m.ver !== g.ver[id]) return this.show(ws);
        g.seen[id] = m.ver; break;
      }
      case 'move': { const id = as(), pass = G.movePass(g, id); this.save(); return this.send(ws, { t: 'pass', id, pass }); }
      case 'caught': current(g.hist.length); G.eliminate(g, as(), false, now); break;
      case 'leave': { const id = as(); G.leave(g, id); this.unseat(id); break; }
      case 'claimHost': {
        const away = this.hostAway();
        if (!away || now - away < HOST_AWAY) throw new G.Refused('The host is still here.');
        g.host = ids[0]; g.hostGone = null; break;
      }
      case 'start': host(); if (m.round !== g.round) return this.show(ws); G.deal(g, now); break;
      case 'remove': host(); G.leave(g, m.id); this.unseat(m.id, 'The host removed you from the room.'); break;
      case 'out': host(); current(g.hist.length); G.eliminate(g, m.id, m.drop, now); break;
      case 'free':
        host();
        if (ids.includes(m.id)) throw new G.Refused('Use “Move a player to their own phone” for that player.');
        G.freeSeat(g, m.id); this.unseat(m.id, 'The host opened your seat so you can rejoin on another device.'); break;
      case 'undo': host(); current(m.n); G.undo(g); break;
      case 'lobby': host(); G.toLobby(g); break;
      default: return this.show(ws);
    }
    this.commit();
  }

  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const g = this.g;
    if (!g?.host || !this.seats(ws).includes(g.host)) return;
    const others = this.ctx.getWebSockets().some(o => o !== ws && this.seats(o).includes(g.host));
    if (others) return;
    g.hostGone = Date.now();
    this.save();
    for (const o of this.ctx.getWebSockets()) if (o !== ws) this.show(o);
  }
}
