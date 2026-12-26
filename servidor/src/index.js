// Servidor multijugador de La Rueda (Cloudflare Workers + Durable Objects).
// Rutas:
//   POST /sala            crea una sala {publica, opciones} -> {codigo}
//   GET  /salas           salas públicas esperando jugadores
//   GET  /rapida          código de una sala pública esperando (o crea una)
//   GET  /ws/CODIGO?id=&nombre=&tk=   conexión en vivo a la sala (WebSocket); tk = sesión de la carrera (opcional)
//   /carrera/ranking | registro | entrar | yo | salir | partida   carrera del jugador y ranking semanal
import {DurableObject} from "cloudflare:workers";
import * as M from "./motor.js";
import {Carrera} from "./carrera.js";
export {Carrera};

const ANIM_MS = 6500, PREVIA_S = 120, PAUSA_MS = 1500, VIDA_SALA_MS = 3 * 3600e3;
const LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const nuevoCodigo = () => Array.from({length: 5}, () => LETRAS[Math.floor(Math.random() * LETRAS.length)]).join("");

const CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type"};
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {"Content-Type": "application/json; charset=utf-8", ...CORS}});

let HISTORIA = null, HISTORIA_AT = 0;
async function historia(env) {
  if (HISTORIA && Date.now() - HISTORIA_AT < 6 * 3600e3) return HISTORIA;
  const r = await fetch(env.HISTORIA_URL + "?t=" + Date.now(), {cf: {cacheTtl: 600}});
  if (!r.ok) throw new Error("historia " + r.status);
  HISTORIA = await r.json(); HISTORIA_AT = Date.now(); return HISTORIA;
}

const sala = (env, codigo) => env.SALA.get(env.SALA.idFromName(codigo));
const lobby = env => env.LOBBY.get(env.LOBBY.idFromName("lobby"));
const carrera = env => env.CARRERA.get(env.CARRERA.idFromName("carrera"));

async function crearSala(env, publica, opciones) {
  for (let k = 0; k < 6; k++) {
    const codigo = nuevoCodigo();
    const r = await sala(env, codigo).fetch("https://sala/crear", {method: "POST", body: JSON.stringify({codigo, publica: !!publica, opciones})});
    if (r.status === 200) return codigo;
  }
  throw new Error("No se pudo crear la sala");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname;
    if (req.method === "OPTIONS") return new Response(null, {headers: CORS});
    try {
      if (p === "/sala" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        return json({codigo: await crearSala(env, b.publica, b.opciones)});
      }
      if (p === "/salas") return lobby(env).fetch("https://lobby/lista");
      if (p === "/rapida") {
        const r = await (await lobby(env).fetch("https://lobby/rapida")).json();
        return json({codigo: r.codigo || await crearSala(env, true, {})});
      }
      const m = p.match(/^\/ws\/([A-Z0-9]{5})$/);
      if (m) {
        if (req.headers.get("Upgrade") !== "websocket") return json({error: "Se espera WebSocket"}, 426);
        return sala(env, m[1]).fetch(req);
      }
      if (/^\/carrera\/(ranking|registro|entrar|yo|salir|partida)$/.test(p)) return carrera(env).fetch(req);   // /carrera/red solo lo usa la sala
      if (p === "/" || p === "/salud") return json({ok: true, juego: "La Rueda"});
      return json({error: "No encontrado"}, 404);
    } catch (e) {
      return json({error: String(e.message || e)}, 500);
    }
  },
};

// ---------- una sala = un Durable Object (guarda la partida y habla con los jugadores)
export class Sala extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.S = null; }

  async cargar() { if (!this.S) this.S = (await this.ctx.storage.get("S")) || null; return this.S; }
  async guardar() { await this.ctx.storage.put("S", this.S); }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/crear") {
      if (await this.cargar()) return new Response("existe", {status: 409});
      const b = await req.json();
      this.S = M.nuevaSala(b.codigo, b.publica, b.opciones);
      await this.guardar(); await this.ctx.storage.setAlarm(Date.now() + VIDA_SALA_MS);
      await this.avisarLobby();
      return new Response("ok");
    }
    // conexión de un jugador
    const S = await this.cargar();
    const par = new WebSocketPair(), [cliente, server] = Object.values(par);
    const id = (url.searchParams.get("id") || "").slice(0, 40) || crypto.randomUUID();
    this.ctx.acceptWebSocket(server, [id]);
    if (!S) { server.send(JSON.stringify({tipo: "error", texto: "No existe esa sala. Revisá el código."})); server.close(4004, "no existe"); }
    else {
      const r = M.unirse(S, id, url.searchParams.get("nombre"));
      const tk = (url.searchParams.get("tk") || "").slice(0, 64); if (r.ok && tk) r.jugador.tk = tk;
      if (!r.ok) { server.send(JSON.stringify({tipo: "error", texto: r.error})); server.close(4003, "no entra"); }
      else { await this.guardar(); this.difundir(); await this.avisarLobby(); }
    }
    return new Response(null, {status: 101, webSocket: cliente});
  }

  async webSocketMessage(ws, data) {
    const S = await this.cargar(); if (!S) return;
    const id = this.ctx.getTags(ws)[0];
    let m; try { m = JSON.parse(data); } catch { return; }
    const esHost = S.host === id;
    const aviso = (texto, ok = false) => ws.send(JSON.stringify({tipo: "msg", texto, ok}));

    if (m.op === "opciones" && esHost && S.fase === "espera") S.opciones = M.limpiarOpciones({...S.opciones, ...m.opciones});
    else if (m.op === "empezar" && esHost && S.fase === "espera") {
      try {
        const r = M.empezar(S, await historia(this.env));
        if (!r.ok) return aviso(r.error);
        S.hasta = Date.now() + PREVIA_S * 1000; S.prox = "girar";
        await this.ctx.storage.setAlarm(S.hasta);
      } catch (e) { return aviso("No se pudieron leer los precios. Probá de nuevo en un rato."); }
    }
    else if (m.op === "operar") {
      const r = M.operar(S, id, m.t, !!m.compra, m.q);
      aviso(r.ok ? "✓ " + r.texto : r.error, r.ok);
      if (!r.ok) return;
    }
    else if (m.op === "listo" && (S.fase === "tanda" || S.fase === "previa")) {
      const j = S.jugadores.find(x => x.id === id); if (j) j.listo = true;
      if (M.todosListos(S)) { await this.guardar(); return this.finDeTanda(); }
    }
    else if (m.op === "ping") return ws.send(JSON.stringify({tipo: "pong"}));
    else if (m.op === "chat") {
      const r = M.chatear(S, id, m.texto);
      if (!r.ok) return r.error ? ws.send(JSON.stringify({tipo: "chat-error", texto: r.error})) : undefined;
      await this.guardar(); return this.difundir();
    }
    else if (m.op === "reac") {   // reacciones al giro: no se guardan, se reenvían a todos
      const j = S.jugadores.find(x => x.id === id && !x.bot);
      if (!j || !M.REACCIONES.includes(m.e) || !["sorteo", "tanda", "espera-giro", "previa"].includes(S.fase)) return;
      this.reac = this.reac || {}; const ahora = Date.now();
      if (ahora - (this.reac[id] || 0) < 800) return; this.reac[id] = ahora;
      for (const w of this.ctx.getWebSockets()) { try { w.send(JSON.stringify({tipo: "reac", e: m.e, n: j.nombre})); } catch {} }
      return;
    }
    else return;
    await this.guardar(); this.difundir(); await this.avisarLobby();
  }

  async webSocketClose(ws) {
    const S = await this.cargar(); if (!S) return;
    const id = this.ctx.getTags(ws)[0];
    if (this.ctx.getWebSockets(id).length > 1) return;      // tiene otra pestaña abierta
    M.salir(S, id);
    if ((S.fase === "tanda" || S.fase === "previa") && M.todosListos(S) && S.jugadores.some(j => !j.bot && j.conectado)) { await this.guardar(); return this.finDeTanda(); }
    await this.guardar(); this.difundir(); await this.avisarLobby();
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }

  // reloj de la partida: fin de la previa / de la tanda, fin de la animación del giro, o limpieza de la sala
  async alarm() {
    const S = await this.cargar(); if (!S) return;
    if (Date.now() - S.creada > VIDA_SALA_MS || (S.fase === "espera" && !S.jugadores.some(j => j.conectado && !j.bot) && Date.now() - S.creada > 600e3)) {
      S.fase = "cerrada"; await this.guardar(); await this.avisarLobby(); return;
    }
    if (S.fase === "fin") { S.fase = "cerrada"; await this.guardar(); return; }      // partida terminada hace rato
    if (S.prox === "girar" && (S.fase === "previa" || S.fase === "tanda")) return this.finDeTanda();
    if (S.prox === "girar" && S.fase === "espera-giro") return this.girar();
    if (S.prox === "abrir" && S.fase === "sorteo") {
      M.abrirTanda(S); S.hasta = Date.now() + S.opciones.tanda * 1000; S.prox = "girar";
      await this.ctx.storage.setAlarm(S.hasta); await this.guardar(); return this.difundir();
    }
    if (S.fase === "espera") await this.ctx.storage.setAlarm(Date.now() + 600e3);   // sigue esperando jugadores
  }

  async finDeTanda() {
    const S = this.S;
    if (M.cerrarTanda(S)) { S.prox = null; S.hasta = null; await this.reportarCarrera(); await this.ctx.storage.setAlarm(Date.now() + 1800e3); await this.guardar(); this.difundir(); return this.avisarLobby(); }
    S.prox = "girar"; S.hasta = null; await this.ctx.storage.setAlarm(Date.now() + PAUSA_MS); await this.guardar(); this.difundir();
  }

  async girar() {
    const S = this.S;
    M.girar(S); S.prox = "abrir"; S.hasta = Date.now() + ANIM_MS;
    await this.ctx.storage.setAlarm(S.hasta); await this.guardar(); this.difundir();
  }

  // al terminar: el resultado de cada jugador con usuario va a su carrera y al ranking semanal (lo calcula el servidor)
  async reportarCarrera() {
    const S = this.S; if (!S.final || S.carreraRes) return;
    const rk = S.final.ranking, conTk = rk.map((x, pos) => ({x, pos, j: S.jugadores.find(j => j.id === x.id)})).filter(o => !o.x.bot && o.j && o.j.tk);
    if (!conTk.length) return;
    const prom = S.final.movs.reduce((s, a) => s + a.mov, 0) / Math.max(1, S.final.movs.length);
    try {
      const r = await carrera(this.env).fetch("https://carrera/carrera/red", {method: "POST", body: JSON.stringify({secreto: "sala-interna", prom,
        humanos: rk.filter(x => !x.bot).length, jugadores: conTk.map(o => ({id: o.x.id, tk: o.j.tk, pos: o.pos, rend: (o.x.valor / M.CAPITAL - 1) * 100}))})});
      S.carreraRes = (await r.json()).resultados || {};
    } catch (e) { S.carreraRes = {}; }
  }

  difundir() {
    for (const ws of this.ctx.getWebSockets()) {
      const id = this.ctx.getTags(ws)[0];
      try { ws.send(JSON.stringify({tipo: "estado", v: M.vista(this.S, id)})); } catch {}
    }
  }

  async avisarLobby() {
    if (!this.S || !this.S.publica) return;
    try { await lobby(this.env).fetch("https://lobby/actualizar", {method: "POST", body: JSON.stringify(M.resumenLobby(this.S))}); } catch {}
  }
}

// ---------- lista de salas públicas
export class Lobby extends DurableObject {
  async fetch(req) {
    const url = new URL(req.url);
    let salas = (await this.ctx.storage.get("salas")) || {};
    const ahora = Date.now();
    for (const [k, s] of Object.entries(salas)) if (s.fase === "cerrada" || s.fase === "fin" || ahora - s.creada > VIDA_SALA_MS) delete salas[k];
    if (url.pathname === "/actualizar") {
      const s = await req.json(); salas[s.codigo] = s;
      if (s.fase === "cerrada" || s.fase === "fin" || (s.fase === "espera" && s.jugadores === 0)) delete salas[s.codigo];
      await this.ctx.storage.put("salas", salas); return new Response("ok");
    }
    const esperando = Object.values(salas).filter(s => s.fase === "espera" && s.jugadores < M.MAX_JUGADORES).sort((a, b) => b.jugadores - a.jugadores);
    if (url.pathname === "/rapida") return json({codigo: (esperando[0] || {}).codigo || null});
    return json({salas: esperando, jugando: Object.values(salas).filter(s => s.fase !== "espera").length});
  }
}
