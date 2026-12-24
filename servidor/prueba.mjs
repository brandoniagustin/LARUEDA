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
console.log("OK · día", S.D, "· eventos", eventos, "· ranking:", vf.final.ranking.map(x => `${x.nombre} ${Math.round(x.valor)}`).join(" | "));
