"""Generate fictional Greentsika-style waste records for the demo (Toliara, Madagascar).

Usage: python3 scripts/make_sample.py
Writes sample-data/*.csv and *.xlsx. All names and figures are invented sample data.
"""
import csv, random, datetime, os
from openpyxl import Workbook

OUT = os.path.join(os.path.dirname(__file__), "..", "sample-data")
COLS = ["id_collecte", "date_heure", "type_dechet", "poids_kg", "code_client", "nom_client",
        "categorie_client", "quartier", "gps", "site_destination", "preuve_elimination",
        "collecteur", "remorque"]

CLIENTS = [
    ("HOT-01", "Hôtel exemple A", "Hôtel", "Mahavatse"),
    ("HOT-02", "Hôtel exemple B", "Hôtel", "Mahavatse"),
    ("HOT-03", "Hôtel exemple C", "Hôtel", "Besakoa"),
    ("HOT-04", "Hôtel exemple D", "Hôtel", "Sanfil"),
    ("RES-01", "Restaurant exemple 1", "Restaurant", "Tanambao"),
    ("RES-02", "Restaurant exemple 2", "Restaurant", "Betania"),
    ("RES-03", "Restaurant exemple 3", "Restaurant", "Ankiembe"),
    ("ECO-01", "École exemple 1", "École", "Tsianaloka"),
    ("ECO-02", "École exemple 2", "École", "Andabizy"),
    ("BUR-01", "Bureau exemple 1", "Bureau", "Besakoa"),
    ("BUR-02", "Bureau exemple 2", "Bureau", "Sanfil"),
    ("HOT-05", "Hôtel exemple E", "Hôtel", "Ankiembe"),
]
DIST_GPS = {"Mahavatse": (-23.3602, 43.6655), "Besakoa": (-23.3513, 43.6702), "Sanfil": (-23.3441, 43.6781),
            "Tanambao": (-23.3489, 43.6735), "Betania": (-23.3698, 43.6650), "Ankiembe": (-23.3285, 43.6820),
            "Tsianaloka": (-23.3370, 43.6744), "Andabizy": (-23.3560, 43.6833)}
DEST = {"plastique": "Centre de tri (Toliara)", "organique": "Plateforme de compostage (Toliara)",
        "mixte": "Décharge municipale de Toliara"}
EVID = ["photo+GPS", "photo+GPS", "confirmation site", "GPS", "photo+GPS"]
COLLECTORS = ["COL-07", "COL-11", "COL-12", "COL-15"]
TRAILERS = ["REM-1", "REM-2", "REM-3"]


def month(year, mon, n_target, seed, bad):
    rnd = random.Random(seed)
    start = datetime.date(year, mon, 1)
    nxt = datetime.date(year + (mon == 12), mon % 12 + 1, 1)
    rows, seq = [], 1
    d = start
    while d < nxt:
        for code, name, cat, q in CLIENTS:
            # hotels/restaurants ~3x a week, schools/offices ~1x (none on Sunday)
            p = 0.45 if cat in ("Hôtel", "Restaurant") else 0.16
            if d.weekday() == 6 or rnd.random() > p:
                continue
            types = ["plastique", "organique"] if cat in ("Hôtel", "Restaurant") else ["plastique", "mixte"]
            for t in types:
                if rnd.random() < 0.15:
                    continue
                base = {"Hôtel": 75, "Restaurant": 45, "École": 22, "Bureau": 14}[cat]
                w = round(base * rnd.uniform(0.6, 1.5) * (0.85 if t == "organique" else 1.0), 1)
                lat, lon = DIST_GPS[q]
                ts = datetime.datetime(d.year, d.month, d.day, rnd.randint(6, 11), rnd.choice([0, 10, 15, 20, 30, 40, 45, 50]))
                rows.append({
                    "id_collecte": f"GTS-{year}{mon:02d}-{seq:04d}",
                    "date_heure": ts.strftime("%Y-%m-%d %H:%M"),
                    "type_dechet": t,
                    "poids_kg": f"{w}",
                    "code_client": code,
                    "nom_client": name,
                    "categorie_client": cat,
                    "quartier": q,
                    "gps": f"{lat + rnd.uniform(-.002, .002):.5f},{lon + rnd.uniform(-.002, .002):.5f}",
                    "site_destination": DEST[t],
                    "preuve_elimination": rnd.choice(EVID) if rnd.random() > 0.04 else "",
                    "collecteur": rnd.choice(COLLECTORS),
                    "remorque": rnd.choice(TRAILERS),
                })
                seq += 1
        d += datetime.timedelta(days=1)
    if bad:
        # realistic data problems so the validation step has something to flag
        rows[17]["poids_kg"] = ""                                     # missing weight
        dup = dict(rows[40]); dup["date_heure"] = dup["date_heure"][:-2] + "55"
        rows.insert(41, dup)                                          # duplicate batch ID
    return rows


def write(rows, stem):
    with open(os.path.join(OUT, stem + ".csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS)
        w.writeheader(); w.writerows(rows)
    wb = Workbook(); ws = wb.active; ws.title = "Collectes"
    ws.append(COLS)
    for r in rows:
        ws.append([float(r[c]) if c == "poids_kg" and r[c] else r[c] for c in COLS])
    wb.save(os.path.join(OUT, stem + ".xlsx"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    nov = month(2026, 11, 150, 11, bad=True)
    dec = month(2026, 12, 150, 12, bad=False)
    write(nov, "greentsika_collectes_2026-11")
    write(dec, "greentsika_collectes_2026-12")
    # tampered copy: one weight changed by 10 kg, for the tamper check
    tam = [dict(r) for r in nov]
    tam[25]["poids_kg"] = f"{float(tam[25]['poids_kg']) + 10:.1f}"
    write(tam, "greentsika_collectes_2026-11_MODIFIE")
    print(len(nov), len(dec), "changed", tam[25]["id_collecte"])
