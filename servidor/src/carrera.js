// Carrera de La Rueda: usuarios (nombre + PIN), puntos, rango, logros, niveles recomendados y ranking semanal.
// El ranking semanal suma solo partidas multijugador (el resultado lo calcula el servidor); las partidas contra bots
// suman puntos, rango y logros a la carrera de cada uno, pero no entran al ranking.
import {DurableObject} from "cloudflare:workers";
import {limpiarTexto} from "./motor.js";
import {RANGOS, LOGROS, NIVELES, normNombre, semanaDe, aplicarPartida, perfil} from "./carrera_logica.js";

// ---------- PIN: PBKDF2 con sal (nunca se guarda el PIN)
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
async function hashPin(pin, salHex) {
  const sal = new Uint8Array(salHex.match(/../g).map(h => parseInt(h, 16)));
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name: "PBKDF2", salt: sal, iterations: 100000, hash: "SHA-256"}, k, 256));
}
const nuevoToken = () => hex(crypto.getRandomValues(new Uint8Array(24)));

const CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type"};
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {"Content-Type": "application/json; charset=utf-8", ...CORS}});
const catalogo = () => ({rangos: RANGOS, logros: LOGROS, niveles: NIVELES});

export class Carrera extends DurableObject {
  async usuarioDeToken(tk) {
    if (!tk || typeof tk !== "string" || tk.length > 64) return null;
    const n = await this.ctx.storage.get("t:" + tk); if (!n) return null;
    const u = await this.ctx.storage.get("u:" + n); return u ? {n, u} : null;
  }

  async fetch(req) {
    const url = new URL(req.url), p = url.pathname.replace(/^\/carrera/, "");
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const st = this.ctx.storage;

    if (p === "/ranking") {
      const sem = semanaDe(), tabla = (await st.get("s:" + sem)) || {};
      const lista = Object.values(tabla).sort((a, b2) => b2.p - a.p);
      const pasada = (await st.get("s:" + semanaDe(Date.now() - 7 * 864e5))) || {};
      const top = Object.values(pasada).sort((a, b2) => b2.p - a.p)[0] || null;
      const yo = url.searchParams.get("yo") ? normNombre(url.searchParams.get("yo")) : null;
      const miPos = yo ? lista.findIndex(x => normNombre(x.n) === yo) : -1;
      return json({semana: sem, top: lista.slice(0, 20), jugadores: lista.length, miPos: miPos >= 0 ? miPos + 1 : null,
                   miPuntos: miPos >= 0 ? lista[miPos].p : null, campeonPasada: top});
    }

    if (p === "/registro" || p === "/entrar") {
      const nombre = String(b.nombre || "").replace(/[<>&"]/g, "").replace(/\s+/g, " ").trim().slice(0, 16), pin = String(b.pin || "");
      if (nombre.length < 3) return json({error: "El nombre tiene que tener al menos 3 letras."}, 400);
      if (!/^\d{4,6}$/.test(pin)) return json({error: "El PIN tiene que tener de 4 a 6 números."}, 400);
      const n = normNombre(nombre);
      const intentos = (await st.get("a:" + n)) || {k: 0, desde: Date.now()};
      if (Date.now() - intentos.desde > 15 * 60e3) { intentos.k = 0; intentos.desde = Date.now(); }
      if (intentos.k >= 5) return json({error: "Demasiados intentos. Probá de nuevo en 15 minutos."}, 429);
      let u = await st.get("u:" + n);
      if (p === "/registro") {
        if (u) return json({error: "Ese nombre ya está usado. Si es tuyo, entrá con tu PIN."}, 409);
        if (/[•\[]/.test(limpiarTexto(nombre)) || !/^[\p{L}\p{N} ._-]+$/u.test(nombre)) return json({error: "Elegí otro nombre (sin insultos ni símbolos raros)."}, 400);
        const sal = hex(crypto.getRandomValues(new Uint8Array(16)));
        u = {nombre, sal, hash: await hashPin(pin, sal), creado: Date.now(), puntos: 0, partidas: 0, logros: [], niveles: {}, tokens: []};
      } else {
        if (!u || (await hashPin(pin, u.sal)) !== u.hash) {
          intentos.k++; await st.put("a:" + n, intentos);
          return json({error: "Nombre o PIN incorrectos."}, 401);
        }
        await st.delete("a:" + n);
      }
      const tk = nuevoToken(); u.tokens = [...(u.tokens || []), tk];
      while (u.tokens.length > 5) await st.delete("t:" + u.tokens.shift());
      await st.put("t:" + tk, n); await st.put("u:" + n, u);
      return json({token: tk, perfil: perfil(u), ...catalogo()});
    }

    const sesion = await this.usuarioDeToken(b.tk || url.searchParams.get("tk"));
    if (p === "/yo") return sesion ? json({perfil: perfil(sesion.u), ...catalogo()}) : json({error: "Sesión vencida"}, 401);
    if (p === "/salir") { if (sesion) { await st.delete("t:" + b.tk); sesion.u.tokens = (sesion.u.tokens || []).filter(t => t !== b.tk); await st.put("u:" + sesion.n, sesion.u); } return json({ok: true}); }

    // partida contra bots (la informa el navegador): suma a la carrera, no al ranking
    if (p === "/partida") {
      if (!sesion) return json({error: "Sesión vencida"}, 401);
      if (!["pp", "prin"].includes(b.nivel)) return json({error: "Nivel inválido"}, 400);
      if (Date.now() - (sesion.u.ultSolo || 0) < 45e3) return json({error: "Muy seguido"}, 429);
      sesion.u.ultSolo = Date.now();
      const r = aplicarPartida(sesion.u, {nivel: b.nivel, pos: b.pos, n: 4, rend: Math.max(-60, Math.min(60, +b.rend || 0)), prom: +b.prom || 0, flags: b.flags || {}});
      await st.put("u:" + sesion.n, sesion.u);
      return json({resultado: r, perfil: perfil(sesion.u)});
    }

    // partida multijugador: la informa la sala (servidor), con el resultado ya calculado. Suma al ranking semanal.
    if (p === "/red") {
      if (b.secreto !== "sala-interna") return json({error: "no"}, 403);
      const out = {};
      const sem = semanaDe(), tabla = (await st.get("s:" + sem)) || {};
      for (const x of b.jugadores || []) {
        const s = await this.usuarioDeToken(x.tk); if (!s) continue;
        const r = aplicarPartida(s.u, {nivel: "red", pos: x.pos, n: b.humanos, rend: x.rend, prom: b.prom, flags: {}});
        const fila = tabla[s.n] = tabla[s.n] || {n: s.u.nombre, p: 0, partidas: 0};
        fila.p += r.puntos; fila.partidas++; fila.n = s.u.nombre;
        s.u.semanas = s.u.semanas || []; const ws = s.u.semanas.find(w => w.s === sem);
        if (ws) ws.p = fila.p; else s.u.semanas.push({s: sem, p: fila.p});
        await st.put("u:" + s.n, s.u);
        out[x.id] = {...r, semana: fila.p};
      }
      await st.put("s:" + sem, tabla);
      return json({resultados: out});
    }
    return json({error: "No encontrado"}, 404);
  }
}
