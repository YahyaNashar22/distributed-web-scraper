"""Plot measured results; matplotlib is only needed for this report utility."""
import json
import os
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "artifacts" / "python"))
os.environ.setdefault("MPLCONFIGDIR", str(root / "artifacts" / "matplotlib"))
import matplotlib  # noqa: E402
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

data = json.loads((root / "artifacts" / "benchmark.json").read_text())
results = data["results"]
fig, ax = plt.subplots(figsize=(7, 4), layout="constrained")
bars = ax.bar([str(r["workers"]) for r in results], [r["pagesPerMinute"] for r in results], color="#168679")
ax.bar_label(bars, fmt="%.0f", padding=4)
ax.set(xlabel="Worker containers (2 concurrent jobs each)", ylabel="Pages per minute", title="Local crawl throughput — 601 pages per run")
ax.set_ylim(0, max(r["pagesPerMinute"] for r in results) * 1.15)
ax.spines[["top", "right"]].set_visible(False)
fig.savefig(root / "artifacts" / "benchmark.png", dpi=180)
fig.savefig(root / "artifacts" / "benchmark.svg")
