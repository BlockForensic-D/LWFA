"""LWFA Fig. 5 (final data, English) and a matching Fig. 4 variant.

Fig. 5: write latency of the four operation classes at 30, 40 and 45 TPS.
Fig. 4 (variant "stacked"): write latency of the twelve write profiles at
25 TPS (LOCKED Figure 1 v0.7.1 data, only re-plotted), in the same encoding.

Input (read-only): per_run_caliper_final.csv written by olah_caliper_final.py.
Per run the bar runs from 0 to the mean latency: the light part is the mean
batch wait (submission to the last submission that joined the same block),
the dark part the mean time after batch (that last submission to the commit
notification). Both parts are measured, not modelled; they add up to the mean.
The diamond is the run's p95. Dashed lines: half and full median block
interval (median over runs of the median commit-to-commit interval).

Usage: python3 -I -B gambar5_final_en.py per_run_caliper_final.csv OUTDIR
"""
import os
import statistics
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import figkit as fk  # noqa: E402
from plotkit import *  # noqa: E402,F401,F403
import plotkit as pk  # noqa: E402

CLASSES = [("RM-INCIDENT", "reads 0 records"), ("RM-ANALYSIS", "reads 1 record"),
           ("ISSUE-DISPOSE", "reads 2 records"), ("OBSERVATION-APPEND", "reads 5 records")]
LOADS = [30, 40, 45]
GROUPS4 = [("M1", ["RM-INCIDENT", "RM-ARTIFACT", "RM-EXAMINATION", "RM-ANALYSIS", "RM-FINDING", "RM-REPORT"]),
           ("M2", ["REVIEW-OPEN", "PACKAGE-REGISTER", "OBSERVATION-APPEND"]),
           ("M3", ["ISSUE-RECORD", "ISSUE-RESPOND", "ISSUE-DISPOSE"])]
C_WAIT, C_AFTER, C_P95 = "C9C6BF", BLUE, ORANGE
XMAX = 3.6
BH, BGAP = 2.7, 0.7
ROW_H = 3 * BH + 2 * BGAP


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
            w, a = float(r["batchWaitMeanMs"]), float(r["afterBatchMeanMs"])
            assert abs(w + a - float(r["latencyMeanMs"])) < 1.0, r["runID"]
    i5 = statistics.median(float(r["commitIntervalMedianS"]) for v in by5.values() for r in v)
    i4 = statistics.median(float(r["commitIntervalMedianS"]) for v in by4.values() for r in v)
    return by5, i5, by4, i4


def legend(f, with_star):
    with f.group("Legend"):
        x, y = 6, 9
        for col, lab in ((C_WAIT, "batch wait"), (C_AFTER, "after batch")):
            f.rect(x, y - 5.6, 8, 4.4, fill=col, name="Legend " + lab)
            f.text(x + 10.5, y, lab, size=S_TICK)
            x += 10.5 + fk.line_width(lab, S_TICK) + 8
        pk.marker(f, "diamond", x + 2.5, y - 2.4, C_P95, r=1.6, name="Legend p95")
        f.text(x + 7, y, "p95", size=S_TICK)
        x += 7 + fk.line_width("p95", S_TICK) + 8
        if with_star:
            f.text(x, y, "∗ not stable", size=S_TICK)


def interval_lines(f, xs, interval, top, bottom):
    with f.group("Block interval lines"):
        for v, lab, anc, dx in ((interval / 2, "½ interval\n%.2f s" % (interval / 2), "end", -2.5),
                                (interval, "block interval\n%.2f s (median)" % interval, "start", 2.5)):
            f.line([(xs(v), bottom), (xs(v), top - 3)], stroke=MUTED, sw=0.7, dash="dash", arrow=False,
                   name="Reference line")
            f.text(xs(v) + dx, top - 13.5, lab, size=S_TICK, anchor=anc, color=MUTED, lh=8)


def run_bars(f, xs, y0, runs, tag0):
    for k, r in enumerate(runs):
        yy = y0 + k * (BH + BGAP)
        w = float(r["batchWaitMeanMs"]) / 1000
        a = float(r["afterBatchMeanMs"]) / 1000
        q = float(r["latencyP95Ms"]) / 1000
        tag = "%s run %d" % (tag0, k + 1)
        f.rect(xs(0), yy, xs(w) - xs(0), BH, fill=C_WAIT, name="Batch wait, " + tag)
        f.rect(xs(w), yy, xs(w + a) - xs(w), BH, fill=C_AFTER, name="After batch, " + tag)
        f.line([(xs(w + a), yy + BH / 2), (xs(q), yy + BH / 2)], stroke="BDBAB3", sw=0.4, arrow=False,
               name="Mean to p95, " + tag)
        pk.marker(f, "diamond", xs(q), yy + BH / 2, C_P95, r=1.15, name="p95, " + tag)
        if r["screeningPass"] != "True":
            f.text(xs(q) + 2.6, yy + BH / 2 + 2.6, "∗", size=S_TICK, name="Not stable, " + tag)


def figure5(by, interval):
    W, H = 241, 220
    f = fk.Fig(W, H, "Fig. 5. Write latency at 30, 40 and 45 TPS, four operation classes, every run")
    legend(f, with_star=True)
    X0 = 4
    load_r = X0 + 97           # right edge of load labels
    px0, px1 = load_r + 5, W - 6
    top, lgap, cgap = 40, 2.6, 6.5
    xs = pk.Scale(0, XMAX, px0, px1)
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
                f.rect(X0, y0, px1 - X0, y1 - y0, fill=PANEL, name="Band " + name)
            mid = (y0 + y1) / 2
            f.text(X0 + 2, mid - 0.6, name, size=S_TICK, bold=True)
            f.text(X0 + 2, mid + 7.4, sub, size=S_TICK, color=MUTED)
            assert X0 + 2 + fk.line_width(name, S_TICK, True) < load_r - 10, name
    pk.axes(f, xs, pk.Scale(0, 1, bottom, top - 3), name="Axes", xticks=[0, 1, 2, 3], yticks=[],
            xlabel="Write latency (s)", xfmt=lambda v: "%d" % v, xlabel_dy=17)
    interval_lines(f, xs, interval, top, bottom)
    with f.group("Runs"):
        for (name, t), y0 in ys.items():
            f.text(load_r, y0 + ROW_H / 2 + 2.4, "%d" % t, size=S_TICK, anchor="end")
            run_bars(f, xs, y0, by[(name, t)], "%s %d TPS" % (name, t))
    f.text(load_r, top - 4.5, "TPS", size=S_TICK, anchor="end", color=MUTED)
    return f


def figure4(by, interval):
    W, H = 241, 214
    f = fk.Fig(W, H, "Fig. 4 (stacked variant). Write latency at 25 TPS, twelve write profiles, every run")
    legend(f, with_star=False)
    X0 = 4
    label_r = X0 + 97
    px0, px1 = label_r + 5, W - 6
    top, pgap, ggap = 40, 2.0, 6.5
    xs = pk.Scale(0, XMAX, px0, px1)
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
                f.rect(X0 + 13, y0, px1 - X0 - 13, y1 - y0, fill=PANEL, name="Band " + g)
            f.line([(X0 + 9, y0 + 1), (X0 + 9, y1 - 1)], stroke=GRAY, sw=0.8, arrow=False, name="Bracket")
            f.vtext(X0 + 4.5, (y0 + y1) / 2, g, size=S_TICK, color=MUTED, bold=True)
    pk.axes(f, xs, pk.Scale(0, 1, bottom, top - 3), name="Axes", xticks=[0, 1, 2, 3], yticks=[],
            xlabel="Write latency (s)", xfmt=lambda v: "%d" % v, xlabel_dy=17)
    interval_lines(f, xs, interval, top, bottom)
    with f.group("Runs"):
        for p, y0 in ys.items():
            f.text(label_r, y0 + ROW_H / 2 + 2.4, p, size=S_TICK, anchor="end")
            assert label_r - fk.line_width(p, S_TICK) > X0 + 13, p
            run_bars(f, xs, y0, by[p], p)
    return f


def main(csv_path, out):
    os.makedirs(out, exist_ok=True)
    by5, i5, by4, i4 = load(csv_path)
    for fig, name in ((figure5(by5, i5), "Fig5_final_EN"), (figure4(by4, i4), "Fig4_stacked_EN")):
        open(os.path.join(out, name + ".svg"), "w").write(fk.to_svg(fig))
        fk.to_pptx([fig], os.path.join(out, "LWFA_%s.pptx" % name), title=fig.title)
        print(name, "%gx%g pt" % (fig.w, fig.h), "font range pt:", fig.min_font(),
              "text overlaps:", pk.text_overlaps(fig))
    print("median block interval: Fig. 5 %.3f s, Fig. 4 %.3f s" % (i5, i4))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "out")
