// Prueba del motor con datos inventados: una partida completa con 2 personas y bots
import * as M from "./src/motor.js";
let semilla = 7; const rnd = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;
const fechas = Array.from({length: 30}, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
const acciones = {};
["GGAL","YPFD","PAMP","BMA","BBAR","SUPV","TXAR","ALUA","CEPU","TGSU2","TGNO4","EDN","CRES","LOMA"].forEach((t, k) =>
  acciones[t] = {nombre: t, cierre: fechas.map((_, i) => 1000 + k * 100 + i * (k % 3 - 1) * 5)});
const S = M.nuevaSala("ABCDE", true, {bots: true, eventos: true, giros: 8});
const ok = (c, m) => { if (!c) { console.error("FALLA:", m); process.exit(1); } };
ok(M.unirse(S, "a", "Agus").ok && M.unirse(S, "b", "Agus").ok, "unirse");
ok(S.jugadores[1].nombre === "Agus 2", "nombre repetido");
ok(S.host === "a", "host");
ok(M.empezar(S, {fechas, acciones}, rnd).ok, "empezar");
ok(S.jugadores.length === 5 && S.fase === "previa", "bots y previa");
ok(!M.unirse(S, "c", "Tarde").ok, "no entra tarde");
ok(M.unirse(S, "b", "x").ok, "reconecta");
const v0 = M.vista(S, "a"); ok(!JSON.stringify(v0).includes('"cie"') && !v0.final && !("D" in v0), "no filtra el cierre real");
const t0 = S.acc[0].t; let r = M.operar(S, "a", t0, true, 10); ok(r.ok, "compra en previa " + r.error);
r = M.operar(S, "a", t0, true, 1e12); ok(!r.ok && /No te alcanza/.test(r.error), "valida plata");
r = M.operar(S, "a", t0, false, 1e9); ok(!r.ok, "valida tenencia");
S.jugadores.find(j=>j.id==="a").listo = true; ok(!M.todosListos(S), "falta b");
M.cerrarTanda(S, rnd);
let giros = 0, eventos = 0;
while (S.fase !== "fin") {
  const u = M.girar(S, rnd); giros++; if (u.tipo !== "pct") eventos++;
  ok(M.operar(S, "a", u.t, true, 1).ok === false, "no opera durante el sorteo");
  M.abrirTanda(S);
  const a = S.acc.find(x => !x.susp); M.operar(S, "b", a.t, true, 5);
  M.cerrarTanda(S, rnd);
}
ok(giros === 8, "8 giros"); ok(eventos <= 2, "máx 2 eventos");
const vf = M.vista(S, "a"); ok(vf.final && vf.final.ranking.length === 5 && vf.acc[0].cie > 0, "final");
// chat: filtro, frecuencia y apagado por el anfitrión
ok(M.chatear(S, "a", "hola che, vamos YPF 🚀", 1000).ok, "chat ok");
ok(!M.chatear(S, "a", "otro", 1500).ok, "chat frecuencia");
ok(M.chatear(S, "b", "sos un pelotudo, entrá a www.estafa.com o llamá al 11 5555 4444", 1000).ok, "chat b");
const ult = S.chat[S.chat.length - 1].t; ok(!/pelotudo|estafa|5555/.test(ult) && /\[link\]/.test(ult) && /\[número\]/.test(ult), "chat filtra: " + ult);
ok(M.vista(S, "a").chat.length === 2 && M.vista(S, "a").chat[0].yo && !M.vista(S, "b").chat[0].yo, "chat en la vista");
S.opciones.chat = false; ok(!M.chatear(S, "a", "hola", 9e9).ok && M.vista(S, "a").chat.length === 0, "chat apagado");
console.log("OK · día", S.D, "· eventos", eventos, "· ranking:", vf.final.ranking.map(x => `${x.nombre} ${Math.round(x.valor)}`).join(" | "));

// ---------- carrera: puntos, rango, logros y niveles
const C = await import("./src/carrera_logica.js");
const u = {nombre: "Agus", puntos: 0, partidas: 0, logros: [], niveles: {}};
let rc = C.aplicarPartida(u, {nivel: "pp", pos: 0, n: 4, rend: 3, prom: 0.5, flags: {dividendo: true}});
ok(rc.puntos === 10 + 30 + 10 + 6 && rc.nuevosLogros.some(l => l.id === "primera") && rc.nuevosLogros.some(l => l.id === "pp_gana") && rc.nuevosLogros.some(l => l.id === "dividendo"), "carrera pp " + JSON.stringify(rc));
C.aplicarPartida(u, {nivel: "pp", pos: 0, n: 4, rend: 1, prom: 2});
ok(C.recomendado(u).recomendado === "prin", "desbloquea Principiante");
for (let k = 0; k < 3; k++) rc = C.aplicarPartida(u, {nivel: "red", pos: 0, n: 3, rend: 5, prom: 1});
ok(u.logros.includes("racha3") && u.logros.includes("red_gana") && rc.rango.nombre !== "Aprendiz", "racha y rango: " + u.puntos + " " + rc.rango.nombre);
ok(C.semanaDe(Date.parse("2026-12-26T15:00:00-03:00")) === "2026-12-21" && C.semanaDe(Date.parse("2026-12-28T01:00:00-03:00")) === "2026-12-28", "semana");
ok(!JSON.stringify(M.vista(S, "a").final.ranking).includes('"id"'), "final sin ids");
ok(M.limpiarTexto("probá con entrar a mercadocontado.com.ar/LARUEDA ya") === "probá con entrar a [link] ya", "link .com.ar: " + M.limpiarTexto("probá con entrar a mercadocontado.com.ar/LARUEDA ya"));
console.log("OK carrera · puntos", u.puntos, "·", C.rangoDe(u.puntos).nombre, "· logros", u.logros.length);
