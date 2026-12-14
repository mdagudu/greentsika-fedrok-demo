"""Build web/index.html: inline core.js, the QR library and the sample CSVs into app.html.
Usage: python3 src/build.py [artifact_or_public_url]
       python3 src/build.py --static https://<user>.github.io/<repo>/   (GitHub Pages build into docs/)
"""
import json, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
src = root / "src"
html = (src / "app.html").read_text(encoding="utf-8")
samples = {k: (root / "sample-data" / f"greentsika_collectes_2026-{m}.csv").read_text(encoding="utf-8") for k, m in (("nov", "11"), ("dec", "12"))}
static = len(sys.argv) > 2 and sys.argv[1] == "--static"
url = sys.argv[2] if static else (sys.argv[1] if len(sys.argv) > 1 else "")
html = (html.replace("/*QRCODE*/", (src / "qrcode.js").read_text(encoding="utf-8"))
            .replace("/*CORE*/", (src / "core.js").read_text(encoding="utf-8"))
            .replace("/*SAMPLES*/", json.dumps(samples, ensure_ascii=False).replace("<", "\\u003c"))
            .replace("/*ARTIFACT_URL*/", url)
            .replace("__GLOGO__", "data:image/webp;base64," + __import__("base64").b64encode((src / "greentsika-logo.webp").read_bytes()).decode()))
if static:
    conf = json.dumps({"adapter": "static", "ledgerBase": "ledger/", "publicBase": url})
    html = html.replace("<!--FEDROK_CONFIG-->", "<script>window.FEDROK_CONFIG=" + conf + "</script>")
out = root / ("docs" if static else "web") / "index.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding="utf-8")
print("built", out, len(html), "bytes")
