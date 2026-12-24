"""Historia de precios para La Rueda: cierres diarios de BYMA (24 hs) de las acciones del panel líder
de los últimos ~2 años, más la caución a 1 día del BCRA (para los niveles que la usen).

Lo usan el servidor multijugador y el juego para sortear el día y valuar al cierre real,
sin depender de que BYMA conteste en el momento de jugar.

Salida: data/historia.json
  {actualizado, fuente, fechas:[AAAA-MM-DD...],
   acciones:{TICKER:{nombre, cierre:[...]}},   # cierre alineado con fechas (null si ese día no operó)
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
    cau = caucion(fechas[0]) or previo.get("caucion", {})
    datos = {
        "actualizado": datetime.now(AR).strftime("%Y-%m-%dT%H:%M%z"),
        "fuente": "BYMA (series históricas, plazo 24 hs) y BCRA (caución a 1 día, var. 150)",
        "fechas": fechas,
        "acciones": {t: {"nombre": PANEL[t], "cierre": [series[t].get(f) for f in fechas]} for t in PANEL if t in series},
        "caucion": {f: v for f, v in cau.items() if f >= fechas[0]},
    }
    os.makedirs(os.path.dirname(SALIDA), exist_ok=True)
    with open(SALIDA, "w", encoding="utf-8") as fh:
        json.dump(datos, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"Listo: {len(fechas)} ruedas, {len(datos['acciones'])} acciones, {len(datos['caucion'])} días de caución.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
