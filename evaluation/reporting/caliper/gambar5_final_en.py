"""Figures 4 and 5: Caliper write latency and completion throughput.

Figure 4 covers twelve write profiles at 25 TPS. Figure 5 covers four profiles
at 30, 40, and 45 TPS. Each bar shows one run's mean connector latency; each
diamond shows its p95. Figure 5 also reports the three-run mean completion
throughput, including the drain period.

Usage: python3 gambar5_final_en.py per_run_caliper_final.csv OUTPUT_DIR
"""
import os
import statistics
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import figkit as fk  # noqa: E402
from plotkit import *  # noqa: E402,F401,F403
import plotkit as pk  # noqa: E402

CLASSES = [("RM-INCIDENT", "M1, incident registration"), ("RM-ANALYSIS", "M1, analysis registration"),
           ("ISSUE-DISPOSE", "M3, challenge disposition"), ("OBSERVATION-APPEND", "M2, review observation")]
LOADS = [30, 40, 45]
GROUPS4 = [("M1", ["RM-INCIDENT", "RM-ARTIFACT", "RM-EXAMINATION", "RM-ANALYSIS", "RM-FINDING", "RM-REPORT"]),
           ("M2", ["REVIEW-OPEN", "PACKAGE-REGISTER", "OBSERVATION-APPEND"]),
           ("M3", ["ISSUE-RECORD", "ISSUE-RESPOND", "ISSUE-DISPOSE"])]
C_MEAN, C_P95, C_TPUT = BLUE, ORANGE, INK
XMAX = 3.6
BH, BGAP = 2.7, 0.7
ROW_H = 3 * BH + 2 * BGAP
W = 241
COL_L = W - 30          # thin rule between the latency panel and the throughput column
PX1 = COL_L - 7         # right end of the latency axis
TPUT_X = W - 7          # right edge of the throughput numbers
HEAD = ("Completion throughput (TPS)", "Mean of 3 runs")


def load(path):
    rows = pk.read_csv(path)
    by5, by4 = {}, {}
    for r in rows:
        if r["profile"] == "RECORD-READ":
            continue
        if r["source"] == "FIG2":
            by5.setdefault((r["profile"], int(r["targetTPS"])), []).append(r)
        elif r["source"] == "FIG1":
            by4.setdefault(r["profile"], []).append(r)
    assert sum(len(v) for v in by5.values()) == 36 and sum(len(v) for v in by4.values()) == 36
    for rr in list(by5.values()) + list(by4.values()):
        assert len(rr) == 3
        rr.sort(key=lambda r: r["startedAt"])
        for r in rr:
            assert float(r["latencyP95Ms"]) / 1000 < XMAX, r["runID"]
    return by5, by4


def legend(f, column=True):
    with f.group("Legend"):
        x, y = 6, 9
        lab = "mean latency per run"
        f.rect(x, y - 5.6, 8, 4.4, fill=C_MEAN, name="Legend " + lab)
        f.text(x + 10.5, y, lab, size=S_TICK)
        x += 10.5 + fk.line_width(lab, S_TICK) + 8
        pk.marker(f, "diamond", x + 2.5, y - 2.4, C_P95, r=1.6, name="Legend p95")
        f.text(x + 7, y, "p95 per run", size=S_TICK)
        right = x + 7 + fk.line_width("p95 per run", S_TICK)
    if not column:
        return
    with f.group("Throughput header"):
        for k, s in enumerate(HEAD):
            f.text(TPUT_X, y + 8.5 * k, s, size=S_TICK, anchor="end", color=MUTED)
        assert TPUT_X - fk.line_width(HEAD[0], S_TICK) > right + 6


def latency_panel(f, top, bottom, column=True):
    xs = pk.Scale(0, XMAX, 4 + 97 + 5, PX1 if column else W - 6)
    pk.axes(f, xs, pk.Scale(0, 1, bottom, top - 3), name="Axes", xticks=[0, 1, 2, 3], yticks=[],
            xlabel="Write latency (s)", xfmt=lambda v: "%d" % v, xlabel_dy=17)
    if column:
        f.line([(COL_L, top - 3), (COL_L, bottom)], stroke=GRAY, sw=0.4, arrow=False,
               name="Throughput column rule")
    return xs


def run_bars(f, xs, y0, runs, tag0):
    for k, r in enumerate(runs):
        yy = y0 + k * (BH + BGAP)
        m = float(r["latencyMeanMs"]) / 1000
        q = float(r["latencyP95Ms"]) / 1000
        tag = "%s run %d" % (tag0, k + 1)
        f.rect(xs(0), yy, xs(m) - xs(0), BH, fill=C_MEAN, name="Mean latency, " + tag)
        f.line([(xs(m), yy + BH / 2), (xs(q), yy + BH / 2)], stroke="BDBAB3", sw=0.4, arrow=False,
               name="Mean to p95, " + tag)
        pk.marker(f, "diamond", xs(q), yy + BH / 2, C_P95, r=1.15, name="p95, " + tag)


def throughput(f, y0, runs, tag):
    m = statistics.mean(float(r["throughputTPS"]) for r in runs)
    f.text(TPUT_X, y0 + ROW_H / 2 + 2.4, "%.1f" % m, size=S_TICK, anchor="end", color=C_TPUT,
           name="Completion throughput, mean of 3 runs, " + tag)
    assert TPUT_X - fk.line_width("%.1f" % m, S_TICK) > COL_L + 3


def figure5(by):
    f = fk.Fig(W, 202, "Fig. 5. Write latency and completion throughput at 30, 40 and 45 TPS, four operation classes")
    legend(f)
    X0, load_r = 4, 4 + 97
    top, lgap, cgap = 22, 2.6, 6.5
    ys, y = {}, top
    for name, _ in CLASSES:
        for li, t in enumerate(LOADS):
            ys[(name, t)] = y
            y += ROW_H + (lgap if li < 2 else 0)
        y += cgap
    bottom = y - cgap + 3
    with f.group("Class bands"):
        for ci, (name, sub) in enumerate(CLASSES):
            y0 = ys[(name, 30)] - 1.6
            y1 = ys[(name, 45)] + ROW_H + 1.6
            if ci % 2 == 1:
                f.rect(X0, y0, W - 4 - X0, y1 - y0, fill=PANEL, name="Band " + name)
            mid = (y0 + y1) / 2
            f.text(X0 + 2, mid - 0.6, name, size=S_TICK, bold=True)
            f.text(X0 + 2, mid + 7.4, sub, size=S_TICK, color=MUTED)
            assert X0 + 2 + fk.line_width(name, S_TICK, True) < load_r - 10, name
            assert X0 + 2 + fk.line_width(sub, S_TICK) < load_r - 10, sub
    xs = latency_panel(f, top, bottom)
    with f.group("Runs"):
        for (name, t), y0 in ys.items():
            f.text(load_r, y0 + ROW_H / 2 + 2.4, "%d" % t, size=S_TICK, anchor="end")
            run_bars(f, xs, y0, by[(name, t)], "%s %d TPS" % (name, t))
            throughput(f, y0, by[(name, t)], "%s %d TPS" % (name, t))
    f.text(load_r, top - 4.5, "TPS", size=S_TICK, anchor="end", color=MUTED)
    return f


def figure4(by):
    f = fk.Fig(W, 190, "Fig. 4. Write latency at 25 TPS, twelve write profiles, every run")
    legend(f, column=False)
    X0, label_r = 4, 4 + 97
    top, pgap, ggap = 16, 2.0, 6.5
    ys, y = {}, top
    for g, profs in GROUPS4:
        for i, p in enumerate(profs):
            ys[p] = y
            y += ROW_H + (pgap if i < len(profs) - 1 else 0)
        y += ggap
    bottom = y - ggap + 3
    with f.group("Group bands"):
        for gi, (g, profs) in enumerate(GROUPS4):
            y0 = ys[profs[0]] - 1.4
            y1 = ys[profs[-1]] + ROW_H + 1.4
            if gi == 1:
                f.rect(X0 + 13, y0, W - 4 - X0 - 13, y1 - y0, fill=PANEL, name="Band " + g)
            f.line([(X0 + 9, y0 + 1), (X0 + 9, y1 - 1)], stroke=GRAY, sw=0.8, arrow=False, name="Bracket")
            f.vtext(X0 + 4.5, (y0 + y1) / 2, g, size=S_TICK, color=MUTED, bold=True)
    xs = latency_panel(f, top, bottom, column=False)
    with f.group("Runs"):
        for p, y0 in ys.items():
            f.text(label_r, y0 + ROW_H / 2 + 2.4, p, size=S_TICK, anchor="end")
            assert label_r - fk.line_width(p, S_TICK) > X0 + 13, p
            run_bars(f, xs, y0, by[p], p)
    return f


def main(csv_path, out):
    os.makedirs(out, exist_ok=True)
    by5, by4 = load(csv_path)
    for fig, name in ((figure5(by5), "Fig5_final_EN"), (figure4(by4), "Fig4_final_EN")):
        open(os.path.join(out, name + ".svg"), "w").write(fk.to_svg(fig))
        fk.to_pptx([fig], os.path.join(out, "LWFA_%s.pptx" % name), title=fig.title)
        print(name, "%gx%g pt" % (fig.w, fig.h), "font range pt:", fig.min_font(),
              "text overlaps:", pk.text_overlaps(fig))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "out")
