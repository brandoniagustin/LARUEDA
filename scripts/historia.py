"""Historia de precios para La Rueda: cierres diarios de BYMA (24 hs) de las acciones del panel líder
de los últimos ~2 años, más la caución a 1 día del BCRA (para los niveles que la usen).

Lo usan el servidor multijugador y el juego para sortear el día y valuar al cierre real,
sin depender de que BYMA conteste en el momento de jugar.

Salida: data/historia.json
  {actualizado, fuente, fechas:[AAAA-MM-DD...],
   acciones:{TICKER:{nombre, cierre:[...], crudo:[...]}},   # alineados con fechas (null si ese día no operó)
       cierre = serie ajustada de BYMA (la que usa el gráfico); crudo = precio real negociado, sin ajustar
   eventos:{TICKER:[{f, tipo:"div", monto, q} | {f, tipo:"ajuste", q}]},
       comparando las dos series: si el factor de ajuste cambia entre un día y el siguiente hubo un evento ese día.
       Un cambio chico (q entre 0,75 y 1) es un dividendo en efectivo: monto = cierre crudo anterior × (1 − q).
       Lo demás (splits, acciones liberadas grandes) se marca como "ajuste" y ese día la acción no juega.
   caucion:{AAAA-MM-DD: tna}}
"""
import json, os, sys, time
from datetime import datetime, timedelta, timezone
import requests

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SALIDA = os.path.join(RAIZ, "data", "historia.json")
AR = timezone(timedelta(hours=-3))

PANEL = {"GGAL": "Galicia", "YPFD": "YPF", "PAMP": "Pampa Energía", "BMA": "Banco Macro", "BBAR": "BBVA Argentina",
         "SUPV": "Supervielle", "TXAR": "Ternium", "ALUA": "Aluar", "CEPU": "Central Puerto", "TGSU2": "TGS",
         "TGNO4": "TGN", "EDN": "Edenor", "CRES": "Cresud", "LOMA": "Loma Negra", "COME": "Comercial del Plata",
         "MIRG": "Mirgor", "TRAN": "Transener", "VALO": "Grupo Valores", "BYMA": "BYMA", "METR": "Metrogas",
         "IRSA": "IRSA", "TECO2": "Telecom", "CVH": "Cablevisión"}

BYMA = "https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/chart/historical-series/history"
SERIES = "https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/bnown/seriesHistoricas/especies"
BCRA = "https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/150"
S = requests.Session()
S.headers["User-Agent"] = "Mozilla/5.0 (La Rueda - Mercado Contado)"


def get_json(url, **kw):
    for verificar in (True, False):          # BYMA y el BCRA a veces fallan con la cadena de certificados
        for intento in range(3):
            try:
                r = S.get(url, timeout=30, verify=verificar, **kw)
                if r.ok:
                    return r.json()
            except requests.exceptions.SSLError:
                break
            except Exception as e:
                print("Reintento", url, e)
                time.sleep(1.5)
    return None


def post_json(url, cuerpo):
    for verificar in (True, False):
        for intento in range(3):
            try:
                r = S.post(url, json=cuerpo, timeout=30, verify=verificar)
                if r.ok:
                    return r.json()
            except requests.exceptions.SSLError:
                break
            except Exception as e:
                print("Reintento", url, e)
                time.sleep(1.5)
    return None


def crudo(ticker, desde, hasta):
    """Cierres reales (sin ajustar) de BYMA, de a ventanas de 30 días (el servicio no acepta más)."""
    out, d = {}, datetime.strptime(desde, "%Y-%m-%d")
    fin = datetime.strptime(hasta, "%Y-%m-%d")
    while d <= fin:
        h = min(d + timedelta(days=29), fin)
        j = post_json(SERIES, {"symbol": ticker, "maturity": "2", "fromDate": d.strftime("%Y-%m-%d"),
                               "toDate": h.strftime("%Y-%m-%d"), "homogeneous": "0", "period": "1"})
        for x in (j or {}).get("data") or []:
            if x.get("precioCierre"):
                out[x["fecha"][:10]] = x["precioCierre"]
        d = h + timedelta(days=1)
        time.sleep(0.25)
    return out


def eventos(fechas, aj, cr):
    """Dividendos y ajustes: donde cambia el factor (ajustada / cruda) entre dos ruedas seguidas."""
    ev = []
    for prev, f in zip(fechas, fechas[1:]):    # solo ruedas seguidas: si falta un dato, no se compara
        if aj.get(prev) and cr.get(prev) and aj.get(f) and cr.get(f):
            q = (aj[prev] / cr[prev]) / (aj[f] / cr[f])
            if abs(q - 1) > 0.002:
                if 0.75 < q < 1:
                    ev.append({"f": f, "tipo": "div", "monto": round(cr[prev] * (1 - q), 4), "q": round(q, 5)})
                else:
                    ev.append({"f": f, "tipo": "ajuste", "q": round(q, 5)})
    return ev


def dia(ts):
    return datetime.fromtimestamp(ts, AR).strftime("%Y-%m-%d")


def serie(ticker, desde, hasta):
    j = get_json(BYMA, params={"symbol": ticker + " 24HS", "resolution": "D", "from": desde, "to": hasta})
    if not j or j.get("s") != "ok" or not j.get("t"):
        return {}
    return {dia(t): c for t, c in zip(j["t"], j["c"]) if c and c > 0}


def caucion(desde):
    j = get_json(BCRA, params={"desde": desde, "hasta": datetime.now(AR).strftime("%Y-%m-%d"), "limit": 3000})
    det = ((j or {}).get("results") or [{}])[0].get("detalle") or []
    return {x["fecha"][:10]: round(float(x["valor"]), 2) for x in det if x.get("valor") is not None}


def main():
    hasta = int(time.time()); desde = hasta - 760 * 86400
    series = {}
    for t in PANEL:
        s = serie(t, desde, hasta)
        print(f"{t}: {len(s)} días")
        if s:
            series[t] = s
        time.sleep(0.4)
    if "GGAL" not in series or len(series) < 15:
        print("Faltan demasiadas series: se deja el archivo anterior.")
        return 1
    fechas = sorted(series["GGAL"])
    previo = json.load(open(SALIDA, encoding="utf-8")) if os.path.exists(SALIDA) else {}
    # precios crudos: se reusan los que ya estaban y se bajan solo los últimos 40 días (o todo, la primera vez)
    hoy = datetime.now(AR).strftime("%Y-%m-%d")
    crudos, evs = {}, {}
    for t in series:
        ant = {}
        pa = (previo.get("acciones") or {}).get(t) or {}
        if pa.get("crudo"):
            ant = {f: c for f, c in zip(previo.get("fechas", []), pa["crudo"]) if c}
        tiene = sorted(ant)
        desde = (datetime.strptime(tiene[-1], "%Y-%m-%d") - timedelta(days=40)).strftime("%Y-%m-%d") if tiene and tiene[0] <= fechas[5] else fechas[0]
        nuevo = crudo(t, desde, hoy)
        ant.update(nuevo)
        crudos[t] = ant
        evs[t] = eventos(fechas, series[t], ant)
        print(f"{t}: {len(ant)} cierres crudos (bajados {len(nuevo)}), {len(evs[t])} eventos")
    cau = caucion(fechas[0]) or previo.get("caucion", {})
    datos = {
        "actualizado": datetime.now(AR).strftime("%Y-%m-%dT%H:%M%z"),
        "fuente": "BYMA (series históricas, plazo 24 hs: ajustada y sin ajustar) y BCRA (caución a 1 día, var. 150)",
        "fechas": fechas,
        "acciones": {t: {"nombre": PANEL[t], "cierre": [series[t].get(f) for f in fechas],
                         "crudo": [crudos.get(t, {}).get(f) for f in fechas]} for t in PANEL if t in series},
        "eventos": {t: e for t, e in evs.items() if e},
        "caucion": {f: v for f, v in cau.items() if f >= fechas[0]},
    }
    os.makedirs(os.path.dirname(SALIDA), exist_ok=True)
    with open(SALIDA, "w", encoding="utf-8") as fh:
        json.dump(datos, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"Listo: {len(fechas)} ruedas, {len(datos['acciones'])} acciones, {len(datos['caucion'])} días de caución.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
