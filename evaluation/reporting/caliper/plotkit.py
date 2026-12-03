"""Small plotting layer on top of figkit: axes, ticks, markers, shared style.

Every mark is a native shape, so the same plot is written to SVG and to an
editable PowerPoint slide. Standard library only.
"""
import csv
import math
import statistics

import figkit as fk

INK, MUTED, GRAY, GRID, PANEL = "0B0B0B", "3A3936", "8D8B84", "E3E1DC", "F7F6F2"
BLUE, BLUE_L, BLUE_D = "1D5AA6", "EDF3FC", "163F73"
ORANGE, ORANGE_D = "D4581F", "8A3D12"
GREEN, GREEN_L, GREEN_M, GREEN_D = "0F8A5F", "F0F8F3", "DDF1E6", "0B5C40"
PURPLE, PURPLE_L = "4A3AA7", "F1EFFA"
RED, RED_D = "C62F2F", "7A1D1D"
AMBER, AMBER_D, AMBER_L = "B67B00", "6E4A00", "FFF4D6"
HATCH = ("o", "F2B48C", "FFF6EF")

S_HEAD, S_TITLE, S_LAB, S_TICK = 8.5, 8, 7.5, 7
LH = 8.6


class Scale:
    """Maps data value v to page coordinate between p0 (at lo) and p1 (at hi)."""

    def __init__(self, lo, hi, p0, p1, log=False):
        self.lo, self.hi, self.p0, self.p1, self.log = lo, hi, p0, p1, log

    def __call__(self, v):
        if self.log:
            t = (math.log10(v) - math.log10(self.lo)) / (math.log10(self.hi) - math.log10(self.lo))
        else:
            t = (v - self.lo) / (self.hi - self.lo)
        return self.p0 + t * (self.p1 - self.p0)


def fmt(v, nd=1):
    s = ("%." + str(nd) + "f") % v
    return s


def axes(f, x, y, name="Axes", xticks=(), yticks=(), xlabel=None, ylabel=None, grid=True,
         xfmt=str, yfmt=str, frame_top=None, ylabel_x=None, xlabel_dy=17, yticks_labels=True, xgrid=True):
    """x, y are Scale objects. Draws grid, axis lines, ticks and labels."""
    x0, x1 = x.p0, x.p1
    y0, y1 = y.p0, y.p1          # y0 = bottom (larger page y), y1 = top
    with f.group(name):
        if grid:
            for v in yticks:
                f.line([(x0, y(v)), (x1, y(v))], stroke=GRID, sw=0.4, arrow=False, name="Grid line")
            for v in (xticks if xgrid else ()):
                f.line([(x(v), y0), (x(v), y1)], stroke=GRID, sw=0.4, arrow=False, name="Grid line")
        f.line([(x0, y0), (x1, y0)], stroke=INK, sw=0.6, arrow=False, name="x axis")
        f.line([(x0, y0), (x0, y1)], stroke=INK, sw=0.6, arrow=False, name="y axis")
        for v in xticks:
            f.line([(x(v), y0), (x(v), y0 + 2.5)], stroke=INK, sw=0.6, arrow=False, name="Tick")
            f.text(x(v), y0 + 10, xfmt(v), size=S_TICK, anchor="middle", color=INK)
        for v in yticks:
            f.line([(x0 - 2.5, y(v)), (x0, y(v))], stroke=INK, sw=0.6, arrow=False, name="Tick")
            if yticks_labels:
                f.text(x0 - 4, y(v) + 2.4, yfmt(v), size=S_TICK, anchor="end", color=INK)
        if xlabel:
            f.text((x0 + x1) / 2, y0 + xlabel_dy + 2, xlabel, size=S_LAB, anchor="middle")
        if ylabel:
            lx = ylabel_x if ylabel_x is not None else x0 - 22
            f.vtext(lx, (y0 + y1) / 2, ylabel, size=S_LAB, bold=False)


def marker(f, shape, cx, cy, color, filled=True, r=2.3, name="Point"):
    fill = color if filled else "FFFFFF"
    sw = 0.8
    if shape == "circle":
        f.ellipse(cx, cy, r, r, fill=fill, stroke=color, sw=sw, name=name)
    elif shape == "square":
        a = r * 0.9
        f.rect(cx - a, cy - a, 2 * a, 2 * a, fill=fill, stroke=color, sw=sw, name=name)
    elif shape == "triangle":
        a = r * 1.25
        f.poly([(cx, cy - a), (cx + a * 0.95, cy + a * 0.7), (cx - a * 0.95, cy + a * 0.7)],
               fill=fill, stroke=color, sw=sw, name=name)
    elif shape == "diamond":
        a = r * 1.3
        f.poly([(cx, cy - a), (cx + a, cy), (cx, cy + a), (cx - a, cy)], fill=fill, stroke=color, sw=sw, name=name)
    elif shape == "bar":   # short horizontal tick (p95 end of a range)
        f.line([(cx - r, cy), (cx + r, cy)], stroke=color, sw=1.0, arrow=False, name=name)
    elif shape == "vbar":
        f.line([(cx, cy - r), (cx, cy + r)], stroke=color, sw=1.0, arrow=False, name=name)


def legend_row(f, x, y, items, gap=10, size=S_TICK):
    """items: (kind, label, spec). kind 'marker': spec=(shape, color, filled);
    'line': spec=(color, dash); 'range': spec=color (dot + bar). Returns end x."""
    with f.group("Legend"):
        for kind, label, spec in items:
            if kind == "marker":
                shape, color, filled = spec
                marker(f, shape, x + 3, y - 2.4, color, filled, name="Legend mark")
                x += 9
            elif kind == "line":
                color, dash = spec
                f.line([(x, y - 2.4), (x + 14, y - 2.4)], stroke=color, sw=0.9, dash=dash, arrow=False,
                       name="Legend line")
                x += 17
            elif kind == "range":
                color = spec
                f.line([(x + 3, y - 0.2), (x + 3, y - 7)], stroke=color, sw=0.8, arrow=False, name="Legend range")
                marker(f, "circle", x + 3, y - 0.2, color, True, r=1.9, name="Legend mean")
                marker(f, "bar", x + 3, y - 7, color, name="Legend p95")
                x += 9
            f.text(x, y, label, size=size)
            x += fk.line_width(label, size) + gap
    return x


def corr(a, b):
    ma, mb = statistics.mean(a), statistics.mean(b)
    num = sum((p - ma) * (q - mb) for p, q in zip(a, b))
    den = math.sqrt(sum((p - ma) ** 2 for p in a) * sum((q - mb) ** 2 for q in b))
    return num / den


def read_csv(path):
    with open(path, newline="") as fh:
        return list(csv.DictReader(fh))


def text_overlaps(fig, pad=0.3):
    """pairs of text boxes that overlap (layout check)."""
    boxes = fig.text_boxes()
    out = []
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            a, b = boxes[i], boxes[j]
            if a[0] + pad < b[2] and b[0] + pad < a[2] and a[1] + pad < b[3] and b[1] + pad < a[3]:
                out.append((a[4]["lines"][0], b[4]["lines"][0]))
    return out
