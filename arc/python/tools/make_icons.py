"""Write the ARC mark's window/taskbar icons into ui-app/public (run after changing arc_agent/brand.py)."""
from pathlib import Path

from arc_agent import brand

out = Path(__file__).resolve().parents[1] / "ui-app" / "public"
for s in (16, 32, 48, 180, 192, 512):
    (out / f"icon-{s}.png").write_bytes(brand.png(s))
(out / "favicon.ico").write_bytes(brand.ico())
(out / "icon.svg").write_text(brand.SVG, "utf-8")
print("wrote", sorted(p.name for p in out.iterdir()))
