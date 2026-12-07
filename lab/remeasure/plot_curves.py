"""Trade-off curves as a PNG: error-level findings per 1000 words on model text against those on human text.

uv run --with matplotlib python -I plot_curves.py <tables dir> <out.png> [1b]
With "1b": panels for cleaned LLMTrace, HAP-E unseen and the Claude corpus (stage 1b tables).
"""
import csv
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

tables, out = sys.argv[1:3]
STAGE_1B = len(sys.argv) > 3 and sys.argv[3] == "1b"
SERIES = [  # ranking, label, color (reference categorical palette, fixed order)
    ("pack_lb", "original pack lb", "#257de0"),
    ("lb_docs30", "paired lb, 30+ model docs", "#f47230"),
    ("pack_cap_ub", "pack lb capped by paired upper bound", "#00b894"),
    ("pack_cap_ub_noskel", "same, no skeletons", "#f2a600"),
]
PANELS = [("llmtrace", "LLMTrace check split"), ("hape_unseen", "HAP-E openings the pack never saw")]
if STAGE_1B:
    PANELS = [("llmtrace", "LLMTrace check split, copies removed"), ("hape_unseen", "HAP-E openings the pack never saw"),
              ("claude", "Claude corpus check split (49 model texts)")]
rows = list(csv.DictReader(open(f"{tables}/curves.tsv"), delimiter="\t"))
pts = list(csv.DictReader(open(f"{tables}/curve_points.tsv"), delimiter="\t"))
fig, axes = plt.subplots(1, len(PANELS), figsize=(5.5 * len(PANELS), 4.6), sharey=True)
for ax, (col, title) in zip(axes, PANELS):
    for name, label, color in SERIES:
        r = [x for x in rows if x["ranking"] == name]
        xs = [float(x[f"{col}_H"]) for x in r]
        ys = [float(x[f"{col}_M"]) for x in r]
        keep = [(a, b) for a, b in zip(xs, ys) if a <= 8]
        ax.plot([a for a, _ in keep], [b for _, b in keep], color=color, lw=2, label=label)
        for p in pts:
            if p["ranking"] == name and p["cut_on"] == col:
                h = float(p[f"{col}_H"])
                m = float(p[f"{col}_M"])
                ax.plot([h], [m], "o", ms=7, color=color, mec="white", mew=2)
    for t in (1.5, 3, 5):
        ax.axvline(t, color="#cccccc", lw=0.8, zorder=0)
    ax.set_title(title, fontsize=11, color="#191919")
    ax.set_xlabel("error-level findings per 1000 words, human text", color="#666666")
    ax.set_xlim(0, 8)
    ax.grid(axis="y", color="#eeeeee")
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
axes[0].set_ylabel("error-level findings per 1000 words, model text", color="#666666")
axes[0].legend(frameon=False, fontsize=9, loc="upper left")
fig.suptitle("Original CLI: 70.7 human / 199.7 model (LLMTrace, copies removed), 58.3 / 184.8 (HAP-E unseen), 65.7 / 69.0 (Claude). Dots: cuts at 1.5, 2.5, 3, 5, 6."
             if STAGE_1B else "Original CLI: 70.7 human / 152.4 model (LLMTrace), 58.3 / 183.9 (HAP-E unseen). Dots: cuts at 1.5, 3, 5.",
             fontsize=10, color="#666666")
fig.tight_layout()
fig.savefig(out, dpi=130, facecolor="white")
