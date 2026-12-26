// Motor de La Rueda (nivel Principiante), sin nada de red: lo usa la sala de Cloudflare y se puede probar con node.
// Todas las decisiones (sorteo del día, de la acción, del %, eventos, operaciones, bots y valuación final) se toman acá.

export const N_ACCIONES = 12, CAPITAL = 10e6, MAX_JUGADORES = 20;
export const PCTS = [-10, -7, -5, -3, -1, 1, 3, 5, 7, 10];
export const P_EVENTO = 0.15, MAX_EVENTOS = 2;
export const BOTS = [{id: "bot-toro", nombre: "Bot Toro 🐂"}, {id: "bot-oso", nombre: "Bot Oso 🐻"}, {id: "bot-paciente", nombre: "Bot Paciente 🐢"}];

export const OPCIONES_BASE = {eventos: true, inicio: "azar", tanda: 60, giros: 12, bots: false, chat: true};

const azar = (n, rnd) => Math.floor(rnd() * n);
const mezclar = (a, rnd) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = azar(i + 1, rnd); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---------- armado de la partida
export function nuevaSala(codigo, publica, opciones) {
  return {codigo, publica, opciones: limpiarOpciones(opciones), fase: "espera", jugadores: [], host: null,
          giro: 0, acc: [], log: [], ultimo: null, eventos: 0, ultEv: -1, ultTipo: null, creada: Date.now(), chat: []};
}

export function limpiarOpciones(o = {}) {
  const r = {...OPCIONES_BASE};
  if (typeof o.eventos === "boolean") r.eventos = o.eventos;
  if (o.inicio === "propia" || o.inicio === "azar") r.inicio = o.inicio;
  if ([45, 60, 90, 120].includes(+o.tanda)) r.tanda = +o.tanda;
  if ([8, 12, 16].includes(+o.giros)) r.giros = +o.giros;
  if (typeof o.bots === "boolean") r.bots = o.bots;
  if (typeof o.chat === "boolean") r.chat = o.chat;
  return r;
}

export function unirse(S, id, nombre) {
  nombre = String(nombre || "Jugador").replace(/[<>&"]/g, "").trim().slice(0, 16) || "Jugador";
  const ya = S.jugadores.find(j => j.id === id);
  if (ya) { ya.conectado = true; return {ok: true, jugador: ya}; }
  if (S.fase !== "espera") return {ok: false, error: "La partida ya arrancó."};
  if (S.jugadores.filter(j => !j.bot).length >= MAX_JUGADORES) return {ok: false, error: "La sala está llena (20 jugadores)."};
  let n = nombre, k = 2; while (S.jugadores.some(j => j.nombre === n)) n = `${nombre} ${k++}`;
  const j = {id, nombre: n, bot: false, conectado: true, listo: false};
  S.jugadores.push(j);
  if (!S.host) S.host = id;
  return {ok: true, jugador: j};
}

export function salir(S, id) {
  const j = S.jugadores.find(x => x.id === id); if (!j) return;
  j.conectado = false;
  if (S.fase === "espera") {                       // antes de arrancar, el que se va libera el lugar
    S.jugadores = S.jugadores.filter(x => x.id !== id);
    if (S.host === id) S.host = (S.jugadores.find(x => !x.bot) || {}).id || null;
  }
}

// historia: {fechas:[...], acciones:{T:{nombre, cierre:[...], crudo:[...]}}, eventos:{T:[{f, tipo, monto}]}}
// Los giros son el día real en pedacitos: cada acción sale al menos una vez y sus giros suman exactamente lo que hizo ese día,
// así que el último precio del juego es el cierre real. Precios reales (sin ajustar) y dividendos reales si los hubo ese día.
export function empezar(S, historia, rnd = Math.random) {
  const F = historia.fechas, tick = Object.keys(historia.acciones), EV = historia.eventos || {};
  const nAcc = Math.min(N_ACCIONES, S.opciones.giros), minimo = Math.min(8, nAcc);
  let mejor = null;
  for (let intento = 0; intento < 10; intento++) {
    const i = 1 + azar(F.length - 1, rnd), D = F[i], A = F[i - 1], lista = [];
    for (const t of mezclar(tick, rnd)) {
      if (lista.length >= nAcc) break;
      const x = historia.acciones[t], ev = (EV[t] || []).find(e => e.f === D);
      if (ev && ev.tipo !== "div") continue;                                    // split u otro ajuste: no juega ese día
      const cr = x.crudo || [], usaC = cr[i - 1] > 0 && cr[i] > 0;
      const ant = usaC ? cr[i - 1] : x.cierre[i - 1], cie = usaC ? cr[i] : x.cierre[i];
      if (!(ant > 0) || !(cie > 0)) continue;
      const mov = (cie / ant - 1) * 100; if (Math.abs(mov) > 35) continue;   // descarta datos raros
      lista.push({t, nom: x.nombre, ant, cie, mov, px: ant, juego: 0, veces: 0, susp: false, div: ev && usaC ? ev.monto : 0});
    }
    const mueve = lista.length >= minimo ? lista.reduce((s2, x) => s2 + Math.abs(x.mov), 0) / lista.length : -1;
    if (!mejor || mueve > mejor.mueve) mejor = {mueve, lista, D, A};
    if (mueve >= 1.5) break;                                                   // un día con movimiento, para que los giros no queden chatos
  }
  if (!mejor || mejor.mueve < 0) return {ok: false, error: "No se pudo sortear una rueda con datos completos."};
  S.D = mejor.D; S.A = mejor.A; S.acc = mejor.lista; S.plan = planGiros(S.acc, S.opciones.giros, rnd);
  if (S.opciones.bots) BOTS.forEach(b => { if (!S.jugadores.some(j => j.id === b.id)) S.jugadores.push({...b, bot: true, conectado: true, listo: true}); });
  S.jugadores.forEach(j => cartera(S, j, !j.bot && S.opciones.inicio === "propia", rnd));
  S.fase = "previa"; S.giro = 0; S.log = [];
  anotar(S, `Se sorteó una rueda. Arrancan todos con $ ${fmt(CAPITAL)}.`);
  return {ok: true};
}

export function planGiros(L, n, rnd = Math.random) {
  const ts = L.map(a => a.t), extra = Array.from({length: Math.max(0, n - ts.length)}, () => ts[azar(ts.length, rnd)]);
  let seq, k = 0; do { seq = mezclar([...ts, ...extra], rnd); } while (k++ < 50 && seq.some((t, i) => i && seq[i - 1] === t));
  const pasos = {};
  L.forEach(a => { const m = seq.filter(t => t === a.t).length, R = a.cie / a.ant, p = [];
    for (let i = 0; i < m - 1; i++) { const e = (1.5 + rnd() * 2.5) * (rnd() < 0.5 ? -1 : 1); p.push(a.mov / m + e); }
    const hecho = p.reduce((x, y) => x * (1 + y / 100), 1); p.push((R / hecho - 1) * 100); pasos[a.t] = p; });
  return seq.map((t, i) => ({t, v: +pasos[t].shift().toFixed(2), ultimo: !seq.slice(i + 1).includes(t)}));
}

function cartera(S, j, propia, rnd) {
  Object.assign(j, {pesos: CAPITAL, pos: {}, costo: {}, inv: {}, real: {}, divs: 0, listo: !!j.bot});
  if (propia) return;
  const elegidas = mezclar(S.acc, rnd).slice(0, 3 + azar(2, rnd)), w = elegidas.map(() => 0.5 + rnd()), tot = w.reduce((a, b) => a + b, 0);
  elegidas.forEach((a, i) => { const q = Math.floor(CAPITAL * 0.7 * w[i] / tot / a.ant);
    j.pos[a.t] = q; j.costo[a.t] = q * a.ant; j.inv[a.t] = q * a.ant; j.pesos -= q * a.ant; });
}

// ---------- giro: sale la acción que toca en el plan y hace su pedazo real del día (con dividendo real si lo pagó)
export function girar(S, rnd = Math.random) {
  S.acc.forEach(x => x.susp = false);
  const paso = S.plan[S.giro], a = S.acc.find(x => x.t === paso.t);
  S.giro++; a.veces++;
  const quien = S.jugadores.filter(j => (j.pos[a.t] || 0) > 0);
  let div = 0;
  if (a.div > 0 && !a.divPagado) {
    a.divPagado = true; div = a.div;
    quien.forEach(j => { const c = j.pos[a.t] * a.div; j.pesos += c; j.real[a.t] = (j.real[a.t] || 0) + c; j.divs += c; });
    anotar(S, `Giro ${S.giro}: 💰 <b>${a.nom} pagó dividendo</b>: $ ${fmt(a.div, 2)} por acción.`);
  }
  a.px = paso.ultimo ? a.cie : a.px * (1 + paso.v / 100); a.juego = (a.px / a.ant - 1) * 100;
  const u = {t: a.t, nom: a.nom, tipo: "pct", pct: paso.v, div, quien: quien.map(j => j.nombre)};
  anotar(S, `Giro ${S.giro}: <b>${a.nom} (${a.t}) ${paso.v > 0 ? "+" : ""}${fmt(paso.v, 2)}%</b>${a.veces > 1 ? ` (salió ${a.veces} veces)` : ""}.`);
  S.ultimo = u; S.fase = "sorteo";
  S.jugadores.forEach(j => j.listo = !!j.bot);
  return u;
}

export function abrirTanda(S) { S.fase = "tanda"; S.jugadores.forEach(j => j.listo = !!j.bot || !j.conectado); }

// cierra la tanda (o la previa): juegan los bots; devuelve true si la partida terminó
export function cerrarTanda(S, rnd = Math.random) {
  S.jugadores.filter(j => j.bot).forEach(j => jugarBot(S, j));
  if (S.giro >= S.opciones.giros) { terminar(S); return true; }
  S.fase = "espera-giro"; return false;
}

export const todosListos = S => S.jugadores.filter(j => !j.bot && j.conectado).every(j => j.listo);

// ---------- operaciones (q en VN)
export function operar(S, id, t, compra, q) {
  if (!(S.fase === "tanda" || S.fase === "previa")) return {ok: false, error: "Esperá a que termine el giro para operar."};
  const j = S.jugadores.find(x => x.id === id), a = S.acc.find(x => x.t === t);
  if (!j || !a) return {ok: false, error: "Operación inválida."};
  if (a.susp) return {ok: false, error: `${a.t} está suspendida en esta tanda.`};
  q = Math.floor(+q); if (!(q > 0)) return {ok: false, error: "Poné una cantidad."};
  if (compra) {
    const max = Math.floor(j.pesos / a.px);
    if (q > max) return {ok: false, error: `No te alcanza: podés comprar hasta ${fmt(max)} VN de ${a.t}.`};
    j.pesos -= q * a.px; j.pos[a.t] = (j.pos[a.t] || 0) + q; j.costo[a.t] = (j.costo[a.t] || 0) + q * a.px; j.inv[a.t] = (j.inv[a.t] || 0) + q * a.px;
  } else {
    const tiene = j.pos[a.t] || 0;
    if (q > tiene) return {ok: false, error: tiene ? `No tenés tanto: de ${a.t} tenés ${fmt(tiene)} VN.` : `No tenés ${a.t} para vender.`};
    const prom = j.costo[a.t] / tiene;
    j.pesos += q * a.px; j.real[a.t] = (j.real[a.t] || 0) + q * (a.px - prom); j.pos[a.t] = tiene - q; j.costo[a.t] = prom * (tiene - q);
  }
  return {ok: true, texto: `${compra ? "Compraste" : "Vendiste"} ${fmt(q)} ${a.t} a $ ${fmt(a.px, a.px < 100 ? 2 : 0)}.`};
}

// bots: el Toro compra lo que sube, el Oso compra caído y vende lo que sube, el Paciente no toca nada
function jugarBot(S, j) {
  const a = S.ultimo && S.acc.find(x => x.t === S.ultimo.t); if (!a || a.susp) return;
  const comprarB = f => { const q = Math.floor(j.pesos * f / a.px); if (q > 0) { j.pesos -= q * a.px; j.pos[a.t] = (j.pos[a.t] || 0) + q; j.costo[a.t] = (j.costo[a.t] || 0) + q * a.px; j.inv[a.t] = (j.inv[a.t] || 0) + q * a.px; } };
  const venderB = f => { const tiene = j.pos[a.t] || 0, q = Math.floor(tiene * f); if (q > 0) { const prom = j.costo[a.t] / tiene; j.pesos += q * a.px; j.real[a.t] = (j.real[a.t] || 0) + q * (a.px - prom); j.pos[a.t] = tiene - q; j.costo[a.t] = prom * (tiene - q); } };
  if (j.id === "bot-toro") { if (a.juego > 0) comprarB(0.4); else venderB(0.5); }
  if (j.id === "bot-oso") { if (a.juego < -4) comprarB(0.5); else if (a.juego > 4) venderB(1); }
}

// ---------- valores y final
export const valor = (S, j, precio = "px") => j.pesos + S.acc.reduce((s, a) => s + (j.pos[a.t] || 0) * a[precio], 0);
export const resultado = (j, a) => (j.real[a.t] || 0) + (j.pos[a.t] || 0) * a.px - (j.costo[a.t] || 0);

function terminar(S) {
  S.fase = "fin";
  S.final = {
    dia: S.D,
    ranking: S.jugadores.map(j => ({id: j.id, nombre: j.nombre, bot: j.bot, valor: valor(S, j, "cie"), divs: j.divs}))
                        .sort((a, b) => b.valor - a.valor),
    movs: S.acc.map(a => ({t: a.t, nom: a.nom, mov: a.mov, cie: a.cie})).sort((a, b) => b.mov - a.mov),
  };
}

// ---------- lo que ve cada jugador (nunca el día ni los cierres reales hasta el final)
export function vista(S, id) {
  const yo = S.jugadores.find(j => j.id === id);
  const v = {
    codigo: S.codigo, publica: S.publica, opciones: S.opciones, fase: S.fase, host: S.host === id, hostNombre: (S.jugadores.find(j => j.id === S.host) || {}).nombre,
    giro: S.giro, giros: S.opciones.giros, ultimo: S.ultimo, hasta: S.hasta || null, ahora: Date.now(), log: S.log.slice(-15),
    jugadores: S.jugadores.map(j => ({nombre: j.nombre, bot: j.bot, conectado: j.conectado, listo: j.listo, yo: j.id === id,
      rend: j.pesos != null ? (valor(S, j) / CAPITAL - 1) * 100 : 0})),
    acc: S.acc.map(a => ({t: a.t, nom: a.nom, px: a.px, juego: a.juego, veces: a.veces, susp: a.susp, ant: a.ant})),
  };
  v.chat = S.opciones.chat ? (S.chat || []).slice(-CHAT_GUARDA).map(m => ({n: m.n, t: m.t, ts: m.ts, yo: m.id === id})) : [];
  if (yo && yo.pesos != null) v.yo = {nombre: yo.nombre, pesos: yo.pesos, pos: yo.pos, costo: yo.costo, inv: yo.inv, real: yo.real, listo: yo.listo};
  if (S.fase === "fin" && S.carreraRes && S.carreraRes[id]) v.carrera = S.carreraRes[id];
  if (S.fase === "fin") { v.final = {...S.final, ranking: S.final.ranking.map(({id: jid, ...x}) => ({...x, yo: jid === id}))}; v.acc.forEach((a, i) => { a.cie = S.acc[i].cie; a.mov = S.acc[i].mov; }); }
  return v;
}

// ---------- chat de la sala: texto libre con filtro (insultos, links, teléfonos y mails), largo y frecuencia limitados
export const CHAT_MAX = 140, CHAT_GUARDA = 40, REACCIONES = ["🚀", "📉", "😱", "😂", "👏", "🔥"];
const MALAS = ["puta", "puto", "putos", "putas", "mierda", "concha", "conchuda", "pija", "verga", "chota", "choto", "pelotudo", "pelotuda",
  "forro", "forra", "hdp", "hijodeputa", "trolo", "trola", "maricon", "puton", "garca", "culiado", "culiao", "cagon", "orto", "sorete",
  "mogolico", "mogolica", "retrasado", "pajero", "pajera", "sudaca", "nazi", "conchudo", "conchuda", "pelotudez"];
const norm = w => w.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[0@]/g, "o").replace(/[1!]/g, "i").replace(/3/g, "e").replace(/4/g, "a").replace(/5\$/g, "s").replace(/(.)\1+/g, "$1");
export function limpiarTexto(t) {
  t = String(t || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, CHAT_MAX);
  t = t.replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "[mail]")
       .replace(/(https?:\/\/|www\.)\S+/gi, "[link]")
       .replace(/\b(?:[\w-]+\.)+(?:com|ar|net|org|io|gg|ly|me|tv|app|xyz|link|site|info|uy|cl|es)\b(?:\/\S*)?/gi, "[link]")
       .replace(/(\+?\d[\d\s-]{6,}\d)/g, "[número]");
  const malas = new Set(MALAS.map(norm));
  t = t.split(" ").map(w => { const n = norm(w.replace(/[^\p{L}\p{N}@$!]/gu, "")); return n && [...malas].some(m => n === m || (m.length >= 5 && n.includes(m))) ? w[0] + "•".repeat(Math.max(2, w.length - 1)) : w; }).join(" ");
  return t;
}
export function chatear(S, id, texto, ahora = Date.now()) {
  if (!S.opciones.chat) return {ok: false, error: "El anfitrión apagó el chat de esta sala."};
  const j = S.jugadores.find(x => x.id === id && !x.bot); if (!j) return {ok: false, error: "No estás en la sala."};
  const t = limpiarTexto(texto); if (!t) return {ok: false, error: ""};
  j.chatTs = (j.chatTs || []).filter(x => ahora - x < 20000);
  if (j.chatTs.length >= 5 || (j.chatTs.length && ahora - j.chatTs[j.chatTs.length - 1] < 1500)) return {ok: false, error: "Esperá un poquito antes de mandar otro mensaje."};
  j.chatTs.push(ahora);
  S.chat = S.chat || []; S.chat.push({id, n: j.nombre, t, ts: ahora}); if (S.chat.length > CHAT_GUARDA) S.chat.shift();
  return {ok: true};
}

export function resumenLobby(S) {
  return {codigo: S.codigo, host: (S.jugadores.find(j => j.id === S.host) || {}).nombre || "—", jugadores: S.jugadores.filter(j => !j.bot).length,
          fase: S.fase, opciones: S.opciones, creada: S.creada, programada: S.programada || null};
}

function anotar(S, t) { S.log.push(t); if (S.log.length > 60) S.log.shift(); }
const fmt = (v, d = 0) => Number(v).toLocaleString("es-AR", {minimumFractionDigits: d, maximumFractionDigits: d});
