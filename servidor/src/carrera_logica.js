// Reglas de la carrera (sin nada de red): puntos, rango, logros y niveles. Las usa la carrera de Cloudflare y la prueba con node.
export const RANGOS = [
  {desde: 0, nombre: "Aprendiz", icono: "🌱"},
  {desde: 200, nombre: "Operador", icono: "📊"},
  {desde: 600, nombre: "Trader", icono: "📈"},
  {desde: 1500, nombre: "Trader Senior", icono: "💼"},
  {desde: 4000, nombre: "Lobo de Wall Street", icono: "🐺"},
];
export const LOGROS = [
  {id: "primera", icono: "🎲", nombre: "Primera partida", desc: "Jugaste tu primera partida."},
  {id: "pp_gana", icono: "🌱", nombre: "Primeros pasos superado", desc: "Ganaste una partida de Primeros pasos."},
  {id: "prin_gana", icono: "🤖", nombre: "Les ganaste a los bots", desc: "Ganaste una partida de Principiante."},
  {id: "red_juega", icono: "👥", nombre: "A la rueda", desc: "Jugaste tu primera partida multijugador."},
  {id: "red_gana", icono: "🏆", nombre: "Campeón de la sala", desc: "Ganaste una partida multijugador."},
  {id: "dividendo", icono: "💰", nombre: "Cobraste dividendos", desc: "Tenías una acción el día que pagó dividendo."},
  {id: "salvada", icono: "🛟", nombre: "Justo a tiempo", desc: "Vendiste una acción antes de que bajara."},
  {id: "diversif", icono: "🧺", nombre: "Diversificado", desc: "Tuviste 5 acciones distintas a la vez."},
  {id: "racha3", icono: "🔥", nombre: "En racha", desc: "Ganaste 3 partidas seguidas."},
  {id: "verde5", icono: "💚", nombre: "Siempre en verde", desc: "Terminaste 5 partidas con ganancia."},
  {id: "diez", icono: "🔟", nombre: "Habitué", desc: "Jugaste 10 partidas."},
  {id: "batir", icono: "🎯", nombre: "Mejor que el mercado", desc: "Le ganaste al promedio del día por más de 2 puntos."},
];
export const NIVELES = {pp: "Primeros pasos", prin: "Principiante", red: "Multijugador"};
const BASE = {pp: 10, prin: 20, red: 30}, PODIO = {pp: [30, 15, 8], prin: [50, 25, 12], red: [80, 40, 20]};

export const normNombre = n => String(n || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
export const rangoDe = p => { let r = RANGOS[0]; for (const x of RANGOS) if (p >= x.desde) r = x; const i = RANGOS.indexOf(r); return {...r, i, prox: RANGOS[i + 1] || null}; };

// semana de lunes a domingo, en hora de Buenos Aires: "2026-12-21"
export function semanaDe(ms = Date.now()) {
  const d = new Date(ms - 3 * 3600e3); const dia = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dia); return d.toISOString().slice(0, 10);
}

export function recomendado(u) {
  const nv = u.niveles || {};
  const g = k => (nv[k] || {}).ganadas || 0, j = k => (nv[k] || {}).jugadas || 0;
  const abiertos = ["pp"];
  if (g("pp") >= 2 || j("pp") >= 5) abiertos.push("prin");
  if (g("prin") >= 2 || j("prin") >= 5) abiertos.push("red");
  return {abiertos, recomendado: abiertos[abiertos.length - 1]};
}

// aplica una partida a la carrera del usuario. r = {nivel, pos (0 = primero), n, rend (%), prom (% del día), flags}
export function aplicarPartida(u, r) {
  const nivel = NIVELES[r.nivel] ? r.nivel : "pp", pos = Math.max(0, r.pos | 0), rend = +r.rend || 0, prom = +r.prom || 0, f = r.flags || {};
  const antes = rangoDe(u.puntos || 0), recAntes = recomendado(u).abiertos.length;
  let pts = BASE[nivel];
  const detalle = [["Jugaste", BASE[nivel]]];
  if (pos < 3 && (r.n || 0) >= 2) { pts += PODIO[nivel][pos]; detalle.push([["Ganaste", "Segundo puesto", "Tercer puesto"][pos], PODIO[nivel][pos]]); }
  if (rend > prom) { pts += 10; detalle.push(["Le ganaste al promedio del día", 10]); }
  if (rend > 0) { const x = Math.min(20, Math.round(rend * 2)); if (x > 0) { pts += x; detalle.push(["Terminaste en verde", x]); } }
  u.puntos = (u.puntos || 0) + pts; u.partidas = (u.partidas || 0) + 1;
  u.niveles = u.niveles || {}; const nv = u.niveles[nivel] = u.niveles[nivel] || {jugadas: 0, ganadas: 0};
  nv.jugadas++; if (pos === 0) nv.ganadas++;
  u.racha = pos === 0 ? (u.racha || 0) + 1 : 0; u.verdes = (u.verdes || 0) + (rend > 0 ? 1 : 0);
  const tiene = new Set(u.logros || []), nuevos = [];
  const dar = (id, c) => { if (c && !tiene.has(id)) { tiene.add(id); nuevos.push(id); } };
  dar("primera", true); dar("pp_gana", nivel === "pp" && pos === 0); dar("prin_gana", nivel === "prin" && pos === 0);
  dar("red_juega", nivel === "red"); dar("red_gana", nivel === "red" && pos === 0 && (r.n || 0) >= 2);
  dar("dividendo", !!f.dividendo); dar("salvada", !!f.salvada); dar("diversif", !!f.diversif);
  dar("racha3", u.racha >= 3); dar("verde5", u.verdes >= 5); dar("diez", u.partidas >= 10); dar("batir", rend - prom > 2);
  u.logros = [...tiene];
  const despues = rangoDe(u.puntos), rec = recomendado(u);
  return {puntos: pts, detalle, total: u.puntos, rango: despues, subioRango: despues.i > antes.i,
          nuevosLogros: nuevos.map(id => LOGROS.find(l => l.id === id)), nivelNuevo: rec.abiertos.length > recAntes ? rec.recomendado : null};
}

export function perfil(u) {
  return {nombre: u.nombre, puntos: u.puntos || 0, partidas: u.partidas || 0, rango: rangoDe(u.puntos || 0), racha: u.racha || 0,
          niveles: u.niveles || {}, logros: u.logros || [], ...recomendado(u), semanas: (u.semanas || []).slice(-8)};
}

