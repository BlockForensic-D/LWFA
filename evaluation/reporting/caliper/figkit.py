"""figkit: draw a figure once, write it as SVG (for the manuscript) and as
native PowerPoint shapes (for editing). Standard library only.

Coordinates are in points (1/72 in), origin top-left. Text uses Arial
metrics (Liberation Sans is metric-compatible) so boxes can be sized
before rendering.
"""
import math
import os
import re
import struct
import zipfile
from xml.sax.saxutils import escape

EMU = 12700  # EMU per point
FONT_FAMILY_SVG = "'Liberation Sans', Arial, Helvetica, sans-serif"
FONT_PPT = "Arial"

# ---------------------------------------------------------------- metrics
_FONT_FILES = {
    (False, False): ["LiberationSans-Regular.ttf", "arial.ttf", "Arial.ttf"],
    (True, False): ["LiberationSans-Bold.ttf", "arialbd.ttf", "Arial Bold.ttf"],
    (False, True): ["LiberationSans-Italic.ttf", "ariali.ttf", "Arial Italic.ttf"],
    (True, True): ["LiberationSans-BoldItalic.ttf", "arialbi.ttf", "Arial Bold Italic.ttf"],
}
_FONT_DIRS = [os.environ.get("FIGKIT_FONT_DIR", ""),
              "/usr/share/fonts/truetype/liberation",
              "/usr/share/fonts/liberation-sans",
              "/Library/Fonts", "/System/Library/Fonts/Supplemental",
              "C:\\Windows\\Fonts"]


class _Metrics:
    def __init__(self, path):
        d = open(path, "rb").read()
        n = struct.unpack(">H", d[4:6])[0]
        t = {}
        for i in range(n):
            tag, _, off, ln = struct.unpack(">4sIII", d[12 + 16 * i:28 + 16 * i])
            t[tag.decode("latin-1")] = off
        self.upem = struct.unpack(">H", d[t["head"] + 18:t["head"] + 20])[0]
        nhm = struct.unpack(">H", d[t["hhea"] + 34:t["hhea"] + 36])[0]
        h = t["hmtx"]
        self.adv = [struct.unpack(">H", d[h + 4 * i:h + 4 * i + 2])[0] for i in range(nhm)]
        self.cmap = {}
        c = t["cmap"]
        nsub = struct.unpack(">H", d[c + 2:c + 4])[0]
        for i in range(nsub):
            pid, eid, off = struct.unpack(">HHI", d[c + 4 + 8 * i:c + 12 + 8 * i])
            if (pid, eid) == (3, 1):
                self._fmt4(d, c + off)

    def _fmt4(self, d, s):
        if struct.unpack(">H", d[s:s + 2])[0] != 4:
            return
        seg = struct.unpack(">H", d[s + 6:s + 8])[0] // 2
        ends = struct.unpack(">%dH" % seg, d[s + 14:s + 14 + 2 * seg])
        p = s + 16 + 2 * seg
        starts = struct.unpack(">%dH" % seg, d[p:p + 2 * seg])
        deltas = struct.unpack(">%dh" % seg, d[p + 2 * seg:p + 4 * seg])
        ro = p + 6 * seg
        roffs = struct.unpack(">%dH" % seg, d[p + 4 * seg:p + 6 * seg])
        for k in range(seg):
            for ch in range(starts[k], ends[k] + 1):
                if ch == 0xFFFF:
                    continue
                if roffs[k] == 0:
                    g = (ch + deltas[k]) & 0xFFFF
                else:
                    a = ro + 2 * k + roffs[k] + 2 * (ch - starts[k])
                    g = struct.unpack(">H", d[a:a + 2])[0]
                    if g:
                        g = (g + deltas[k]) & 0xFFFF
                self.cmap[ch] = g

    def width(self, s, size):
        tot = 0
        for ch in s:
            g = self.cmap.get(ord(ch), 0)
            tot += self.adv[min(g, len(self.adv) - 1)]
        return tot * size / self.upem


_metrics = {}


def _get_metrics(bold, italic):
    key = (bold, italic)
    if key not in _metrics:
        m = None
        for d in _FONT_DIRS:
            for f in _FONT_FILES[key]:
                p = os.path.join(d, f) if d else ""
                if p and os.path.exists(p):
                    m = _Metrics(p)
                    break
            if m:
                break
        _metrics[key] = m
    return _metrics[key]


def text_width(s, size, bold=False, italic=False):
    m = _get_metrics(bold, italic)
    if m is None:  # no font found: rough Arial average
        return len(s) * size * (0.56 if bold else 0.52)
    return m.width(s, size)


# ---------------------------------------------------------------- text markup
# **bold**, *italic*, _{subscript}
_TOKEN = re.compile(r"(\*\*|\*|_\{[^}]*\})")
SUB_SCALE = 0.68


def parse_runs(s):
    runs, b, i = [], False, False
    for part in _TOKEN.split(s):
        if not part:
            continue
        if part == "**":
            b = not b
        elif part == "*":
            i = not i
        elif part.startswith("_{"):
            runs.append((part[2:-1], b, i, True))
        else:
            runs.append((part, b, i, False))
    return runs


def line_width(s, size, bold=False):
    w = 0
    for txt, b, i, sub in parse_runs(s):
        w += text_width(txt, size * (SUB_SCALE if sub else 1), b or bold, i)
    return w


# ---------------------------------------------------------------- figure model
class Fig:
    """Primitive list. Every primitive is a dict; groups nest."""

    def __init__(self, w, h, title):
        self.w, self.h, self.title = w, h, title
        self.items = []
        self._stack = [self.items]

    # grouping -------------------------------------------------------
    def group(self, name):
        fig = self

        class _G:
            def __enter__(self_):
                g = {"k": "group", "name": name, "items": []}
                fig._stack[-1].append(g)
                fig._stack.append(g["items"])
                return g

            def __exit__(self_, *a):
                fig._stack.pop()
        return _G()

    def _add(self, d):
        self._stack[-1].append(d)
        return d

    # primitives -----------------------------------------------------
    def rect(self, x, y, w, h, fill=None, stroke=None, sw=0.75, dash=None,
             rx=0, hatch=None, name="Rectangle", text=None, size=7, color="0B0B0B",
             bold=True):
        return self._add(dict(k="rect", x=x, y=y, w=w, h=h, fill=fill, stroke=stroke,
                              sw=sw, dash=dash, rx=rx, hatch=hatch, name=name,
                              text=text, size=size, color=color, bold=bold))

    def ellipse(self, cx, cy, rx, ry, fill=None, stroke=None, sw=0.75, name="Oval",
                text=None, size=7, color="FFFFFF", bold=True, dash=None):
        return self._add(dict(k="ellipse", cx=cx, cy=cy, rx=rx, ry=ry, fill=fill,
                              stroke=stroke, sw=sw, name=name, text=text, size=size,
                              color=color, bold=bold, dash=dash))

    def path(self, cmds, fill=None, stroke=None, sw=0.75, dash=None, head=False,
             tail=False, name="Freeform", join="round"):
        """cmds: [('M',x,y),('L',x,y),('C',x1,y1,x2,y2,x,y),('Z',)]"""
        return self._add(dict(k="path", cmds=cmds, fill=fill, stroke=stroke, sw=sw,
                              dash=dash, head=head, tail=tail, name=name, join=join))

    def line(self, pts, stroke="0B0B0B", sw=0.9, dash=None, arrow=True, head=False,
             name="Arrow"):
        if len(pts) == 2:
            return self._add(dict(k="line", p=pts, stroke=stroke, sw=sw, dash=dash,
                                  tail=arrow, head=head, name=name))
        cmds = [("M",) + tuple(pts[0])] + [("L",) + tuple(p) for p in pts[1:]]
        return self.path(cmds, stroke=stroke, sw=sw, dash=dash, tail=arrow, head=head,
                         name=name)

    def vtext(self, cx, cy, s, size=7, color="0B0B0B", bold=True, name=None):
        """single line rotated -90 degrees, centred on (cx, cy)"""
        return self._add(dict(k="vtext", x=cx, y=cy, s=s, size=size, color=color, bold=bold,
                              name=name or ("Text: " + s)))

    def text(self, x, y, s, size=7, color="0B0B0B", anchor="start", bold=False,
             lh=None, name=None):
        """y = baseline of the first line; s may contain '\\n'."""
        lines = s.split("\n")
        lh = lh or round(size * 1.18, 2)
        return self._add(dict(k="text", x=x, y=y, lines=lines, size=size, color=color,
                              anchor=anchor, bold=bold, lh=lh,
                              name=name or ("Text: " + re.sub(r"[*_{}]", "", lines[0])[:40])))

    def poly(self, pts, **kw):
        cmds = [("M",) + tuple(pts[0])] + [("L",) + tuple(p) for p in pts[1:]] + [("Z",)]
        return self.path(cmds, **kw)

    # checks -----------------------------------------------------------
    def text_boxes(self):
        out = []

        def walk(items):
            for it in items:
                if it["k"] == "group":
                    walk(it["items"])
                elif it["k"] == "text":
                    w = max(line_width(l, it["size"], it["bold"]) for l in it["lines"])
                    x0 = {"start": it["x"], "middle": it["x"] - w / 2, "end": it["x"] - w}[it["anchor"]]
                    top = it["y"] - 0.905 * it["size"]
                    bot = it["y"] + (len(it["lines"]) - 1) * it["lh"] + 0.212 * it["size"]
                    out.append((x0, top, x0 + w, bot, it))
        walk(self.items)
        return out

    def min_font(self):
        sizes = []

        def walk(items):
            for it in items:
                if it["k"] == "group":
                    walk(it["items"])
                elif it["k"] in ("text", "vtext") or it.get("text"):
                    sizes.append(it["size"])
        walk(self.items)
        return min(sizes), max(sizes)


# ---------------------------------------------------------------- SVG backend
def _f(v):
    s = ("%.2f" % v).rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def _dash_svg(dash, sw):
    if not dash:
        return ""
    on, off = {"dash": (4, 3), "sysDash": (3, 1), "sysDot": (1, 1), "lgDash": (8, 3)}[dash]
    return ' stroke-dasharray="%s %s"' % (_f(on * sw), _f(off * sw))


def _svg_runs(line, size, bold):
    out, dy_cur = [], 0.0
    for txt, b, i, sub in parse_runs(line):
        attrs = []
        if b or bold:
            attrs.append('font-weight="bold"')
        if i:
            attrs.append('font-style="italic"')
        want = 0.25 * size if sub else 0.0
        if want != dy_cur:
            attrs.append('dy="%s"' % _f(want - dy_cur))
            dy_cur = want
        if sub:
            attrs.append('font-size="%s"' % _f(size * SUB_SCALE))
        out.append("<tspan %s>%s</tspan>" % (" ".join(attrs), escape(txt)) if attrs
                   else escape(txt))
    if dy_cur:
        out.append('<tspan dy="%s">\u200b</tspan>' % _f(-dy_cur))
    return "".join(out)


def to_svg(fig, desc=""):
    markers = {}
    o = []

    def marker(color):
        markers[color] = 1
        return "url(#ah-%s)" % color

    def stroke_attrs(it):
        if not it.get("stroke"):
            return ' stroke="none"'
        s = ' stroke="#%s" stroke-width="%s"' % (it["stroke"], _f(it["sw"]))
        s += _dash_svg(it.get("dash"), it["sw"])
        return s

    def fill_attr(it):
        if it.get("hatch"):
            return ' fill="url(#hatch-%s)"' % it["hatch"][0]
        return ' fill="#%s"' % it["fill"] if it.get("fill") else ' fill="none"'

    hatches = {}

    def walk(items, ind):
        for it in items:
            k = it["k"]
            if k == "group":
                o.append('%s<g id="%s">' % (ind, re.sub(r"[^A-Za-z0-9_-]", "_", it["name"])))
                walk(it["items"], ind + "  ")
                o.append(ind + "</g>")
            elif k == "rect":
                if it.get("hatch"):
                    hatches[it["hatch"][0]] = it["hatch"]
                o.append('%s<rect x="%s" y="%s" width="%s" height="%s"%s%s%s/>' % (
                    ind, _f(it["x"]), _f(it["y"]), _f(it["w"]), _f(it["h"]),
                    ' rx="%s"' % _f(it["rx"]) if it["rx"] else "", fill_attr(it), stroke_attrs(it)))
                if it.get("text"):
                    cx, cy = it["x"] + it["w"] / 2, it["y"] + it["h"] / 2
                    o.append('%s<text x="%s" y="%s" font-size="%s" fill="#%s" text-anchor="middle"%s>%s</text>' % (
                        ind, _f(cx), _f(cy + 0.35 * it["size"]), _f(it["size"]), it["color"],
                        ' font-weight="bold"' if it["bold"] else "", escape(it["text"])))
            elif k == "ellipse":
                o.append('%s<ellipse cx="%s" cy="%s" rx="%s" ry="%s"%s%s/>' % (
                    ind, _f(it["cx"]), _f(it["cy"]), _f(it["rx"]), _f(it["ry"]),
                    fill_attr(it), stroke_attrs(it)))
                if it.get("text"):
                    o.append('%s<text x="%s" y="%s" font-size="%s" fill="#%s" text-anchor="middle"%s>%s</text>' % (
                        ind, _f(it["cx"]), _f(it["cy"] + 0.35 * it["size"]), _f(it["size"]), it["color"],
                        ' font-weight="bold"' if it["bold"] else "", escape(it["text"])))
            elif k in ("path", "line"):
                if k == "line":
                    (x1, y1), (x2, y2) = it["p"]
                    d = "M%s,%s L%s,%s" % (_f(x1), _f(y1), _f(x2), _f(y2))
                else:
                    parts = []
                    for c in it["cmds"]:
                        if c[0] == "Z":
                            parts.append("Z")
                        else:
                            parts.append(c[0] + ",".join(_f(v) for v in c[1:]))
                    d = " ".join(parts)
                extra = ""
                if it.get("tail") and it.get("stroke"):
                    extra += ' marker-end="%s"' % marker(it["stroke"])
                if it.get("head") and it.get("stroke"):
                    extra += ' marker-start="%s"' % marker(it["stroke"])
                join = ' stroke-linejoin="round"' if it.get("join", "round") == "round" else ""
                o.append('%s<path d="%s"%s%s%s%s/>' % (ind, d, fill_attr(it), stroke_attrs(it), join, extra))
            elif k == "vtext":
                o.append('%s<text x="%s" y="%s" font-size="%s" fill="#%s" text-anchor="middle"%s transform="rotate(-90 %s %s)">%s</text>' % (
                    ind, _f(it["x"]), _f(it["y"] + 0.35 * it["size"]), _f(it["size"]), it["color"],
                    ' font-weight="bold"' if it["bold"] else "", _f(it["x"]), _f(it["y"]),
                    _svg_runs(it["s"], it["size"], False)))
            elif k == "text":
                for n, line in enumerate(it["lines"]):
                    o.append('%s<text x="%s" y="%s" font-size="%s" fill="#%s"%s%s>%s</text>' % (
                        ind, _f(it["x"]), _f(it["y"] + n * it["lh"]), _f(it["size"]), it["color"],
                        ' text-anchor="%s"' % it["anchor"] if it["anchor"] != "start" else "",
                        ' font-weight="bold"' if it["bold"] else "",
                        _svg_runs(line, it["size"], False)))

    walk(fig.items, "  ")
    defs = ["<defs>"]
    for c in markers:
        # PowerPoint tailEnd type=triangle w=lg len=lg = 5 x line width
        defs.append('  <marker id="ah-%s" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="strokeWidth" '
                    'markerWidth="5" markerHeight="5" orient="auto-start-reverse">'
                    '<path d="M0,0 L10,5 L0,10 z" fill="#%s"/></marker>' % (c, c))
    for key, (name, fg, bg) in hatches.items():
        defs.append('  <pattern id="hatch-%s" width="3.2" height="3.2" patternUnits="userSpaceOnUse" '
                    'patternTransform="rotate(45)"><rect width="3.2" height="3.2" fill="#%s"/>'
                    '<line x1="0" y1="0" x2="0" y2="3.2" stroke="#%s" stroke-width="1.1"/></pattern>' % (key, bg, fg))
    defs.append("</defs>")
    head = ('<svg xmlns="http://www.w3.org/2000/svg" width="%spt" height="%spt" viewBox="0 0 %s %s" '
            'font-family="%s" role="img">\n<title>%s</title>\n<desc>%s</desc>\n' % (
                _f(fig.w), _f(fig.h), _f(fig.w), _f(fig.h), escape(FONT_FAMILY_SVG, {"'": "&apos;"}),
                escape(fig.title), escape(desc)))
    return head + "\n".join(defs) + "\n" + "\n".join(o) + "\n</svg>\n"


# ---------------------------------------------------------------- PPTX backend
NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')

# baseline of the first line sits this far below the top of a text box
# (exact line spacing); calibrated against LibreOffice Impress 24.2.
PPT_BASELINE = {"k_size": 0.905, "k_lead": 0.0}


def _e(v):
    return str(int(round(v * EMU)))


class _Ids:
    def __init__(self):
        self.n = 1

    def next(self):
        self.n += 1
        return self.n


def _ln_xml(it, ):
    if not it.get("stroke"):
        return "<a:ln><a:noFill/></a:ln>"
    s = '<a:ln w="%s" cap="flat"><a:solidFill><a:srgbClr val="%s"/></a:solidFill>' % (_e(it["sw"]), it["stroke"])
    if it.get("dash"):
        s += '<a:prstDash val="%s"/>' % it["dash"]
    s += "<a:round/>" if it.get("join", "round") == "round" else "<a:miter lim=\"800000\"/>"
    if it.get("head"):
        s += '<a:headEnd type="triangle" w="lg" len="lg"/>'
    if it.get("tail"):
        s += '<a:tailEnd type="triangle" w="lg" len="lg"/>'
    return s + "</a:ln>"


def _fill_xml(it):
    if it.get("hatch"):
        _, fg, bg = it["hatch"]
        return ('<a:pattFill prst="ltUpDiag"><a:fgClr><a:srgbClr val="%s"/></a:fgClr>'
                '<a:bgClr><a:srgbClr val="%s"/></a:bgClr></a:pattFill>' % (fg, bg))
    if it.get("fill"):
        return '<a:solidFill><a:srgbClr val="%s"/></a:solidFill>' % it["fill"]
    return "<a:noFill/>"


def _rpr(size, bold, italic, color, sub):
    return ('<a:rPr lang="en-US" sz="%d"%s%s%s dirty="0"><a:solidFill><a:srgbClr val="%s"/></a:solidFill>'
            '<a:latin typeface="%s"/><a:cs typeface="%s"/></a:rPr>' % (
                int(round(size * 100)), ' b="1"' if bold else ' b="0"', ' i="1"' if italic else "",
                ' baseline="-25000"' if sub else "", color, FONT_PPT, FONT_PPT))


def _para(line, size, color, bold, algn, lh=None):
    ppr = '<a:pPr algn="%s">' % algn
    if lh:
        ppr += '<a:lnSpc><a:spcPts val="%d"/></a:lnSpc>' % int(round(lh * 100))
    ppr += '<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>'
    runs = ""
    for txt, b, i, sub in parse_runs(line):
        runs += "<a:r>%s<a:t>%s</a:t></a:r>" % (_rpr(size, b or bold, i, color, sub), escape(txt))
    return "<a:p>%s%s<a:endParaRPr lang=\"en-US\" sz=\"%d\" dirty=\"0\"/></a:p>" % (ppr, runs, int(round(size * 100)))


def _sp(ids, name, x, y, w, h, geom, it, txbody=""):
    return ('<p:sp><p:nvSpPr><p:cNvPr id="%d" name="%s"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
            '<p:spPr><a:xfrm><a:off x="%s" y="%s"/><a:ext cx="%s" cy="%s"/></a:xfrm>%s%s%s</p:spPr>%s</p:sp>' % (
                ids.next(), escape(name, {'"': "&quot;"}), _e(x), _e(y), _e(max(w, 0.01)), _e(max(h, 0.01)),
                geom, _fill_xml(it), _ln_xml(it), txbody))


def _shape_text(it):
    if not it.get("text"):
        return ""
    return ('<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" rtlCol="0">'
            '<a:noAutofit/></a:bodyPr><a:lstStyle/>%s</p:txBody>' % _para(it["text"], it["size"], it["color"], it["bold"], "ctr"))


def _bbox(items):
    xs, ys = [], []
    for it in items:
        k = it["k"]
        if k == "group":
            b = _bbox(it["items"])
            xs += [b[0], b[2]]
            ys += [b[1], b[3]]
        elif k == "rect":
            xs += [it["x"], it["x"] + it["w"]]
            ys += [it["y"], it["y"] + it["h"]]
        elif k == "ellipse":
            xs += [it["cx"] - it["rx"], it["cx"] + it["rx"]]
            ys += [it["cy"] - it["ry"], it["cy"] + it["ry"]]
        elif k == "line":
            xs += [p[0] for p in it["p"]]
            ys += [p[1] for p in it["p"]]
        elif k == "path":
            for c in it["cmds"]:
                xs += list(c[1::2])
                ys += list(c[2::2])
        elif k == "vtext":
            w = line_width(it["s"], it["size"], it["bold"])
            xs += [it["x"] - it["size"] * 0.6, it["x"] + it["size"] * 0.6]
            ys += [it["y"] - w / 2, it["y"] + w / 2]
        elif k == "text":
            w = max(line_width(l, it["size"], it["bold"]) for l in it["lines"])
            x0 = {"start": it["x"], "middle": it["x"] - w / 2, "end": it["x"] - w}[it["anchor"]]
            xs += [x0, x0 + w]
            ys += [it["y"] - it["size"], it["y"] + len(it["lines"]) * it["lh"]]
    return min(xs), min(ys), max(xs), max(ys)


def _shapes_xml(items, ids):
    o = []
    for it in items:
        k = it["k"]
        if k == "group":
            x0, y0, x1, y1 = _bbox(it["items"])
            inner = _shapes_xml(it["items"], ids)
            gid = ids.next()
            o.append('<p:grpSp><p:nvGrpSpPr><p:cNvPr id="%d" name="%s"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
                     '<p:grpSpPr><a:xfrm><a:off x="%s" y="%s"/><a:ext cx="%s" cy="%s"/>'
                     '<a:chOff x="%s" y="%s"/><a:chExt cx="%s" cy="%s"/></a:xfrm></p:grpSpPr>%s</p:grpSp>' % (
                         gid, escape(it["name"], {'"': "&quot;"}), _e(x0), _e(y0), _e(x1 - x0), _e(y1 - y0),
                         _e(x0), _e(y0), _e(x1 - x0), _e(y1 - y0), inner))
        elif k == "rect":
            if it["rx"]:
                adj = int(round(it["rx"] / min(it["w"], it["h"]) * 100000))
                geom = '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val %d"/></a:avLst></a:prstGeom>' % adj
            else:
                geom = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
            o.append(_sp(ids, it["name"], it["x"], it["y"], it["w"], it["h"], geom, it, _shape_text(it)))
        elif k == "ellipse":
            geom = '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
            o.append(_sp(ids, it["name"], it["cx"] - it["rx"], it["cy"] - it["ry"], 2 * it["rx"], 2 * it["ry"],
                         geom, it, _shape_text(it)))
        elif k == "line":
            (x1, y1), (x2, y2) = it["p"]
            flip = (' flipH="1"' if x2 < x1 else "") + (' flipV="1"' if y2 < y1 else "")
            o.append('<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="%d" name="%s"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>'
                     '<p:spPr><a:xfrm%s><a:off x="%s" y="%s"/><a:ext cx="%s" cy="%s"/></a:xfrm>'
                     '<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:noFill/>%s</p:spPr></p:cxnSp>' % (
                         ids.next(), escape(it["name"], {'"': "&quot;"}), flip, _e(min(x1, x2)), _e(min(y1, y2)),
                         _e(abs(x2 - x1)), _e(abs(y2 - y1)), _ln_xml(it)))
        elif k == "path":
            xs = [v for c in it["cmds"] for v in c[1::2]]
            ys = [v for c in it["cmds"] for v in c[2::2]]
            x0, y0 = min(xs), min(ys)
            w, h = max(max(xs) - x0, 0.01), max(max(ys) - y0, 0.01)

            def pt(x, y):
                return '<a:pt x="%s" y="%s"/>' % (_e(x - x0), _e(y - y0))
            segs = ""
            for c in it["cmds"]:
                if c[0] == "M":
                    segs += "<a:moveTo>%s</a:moveTo>" % pt(c[1], c[2])
                elif c[0] == "L":
                    segs += "<a:lnTo>%s</a:lnTo>" % pt(c[1], c[2])
                elif c[0] == "C":
                    segs += "<a:cubicBezTo>%s%s%s</a:cubicBezTo>" % (pt(c[1], c[2]), pt(c[3], c[4]), pt(c[5], c[6]))
                elif c[0] == "Z":
                    segs += "<a:close/>"
            pfill = "" if it.get("fill") or it.get("hatch") else ' fill="none"'
            geom = ('<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>'
                    '<a:pathLst><a:path w="%s" h="%s"%s>%s</a:path></a:pathLst></a:custGeom>' % (_e(w), _e(h), pfill, segs))
            o.append(_sp(ids, it["name"], x0, y0, w, h, geom, it))
        elif k == "vtext":
            w = line_width(it["s"], it["size"], it["bold"]) + 2
            h = it["size"] * 1.2
            body = ('<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" rtlCol="0">'
                    '<a:noAutofit/></a:bodyPr><a:lstStyle/>%s</p:txBody>' % _para(it["s"], it["size"], it["color"], it["bold"], "ctr"))
            o.append('<p:sp><p:nvSpPr><p:cNvPr id="%d" name="%s"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
                     '<p:spPr><a:xfrm rot="16200000"><a:off x="%s" y="%s"/><a:ext cx="%s" cy="%s"/></a:xfrm>'
                     '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>%s</p:sp>' % (
                         ids.next(), escape(it["name"], {'"': "&quot;"}), _e(it["x"] - w / 2), _e(it["y"] - h / 2),
                         _e(w), _e(h), body))
        elif k == "text":
            size, lh = it["size"], it["lh"]
            w = max(line_width(l, size, it["bold"]) for l in it["lines"]) + 1.5
            algn = {"start": "l", "middle": "ctr", "end": "r"}[it["anchor"]]
            x0 = {"start": it["x"], "middle": it["x"] - w / 2, "end": it["x"] - w}[it["anchor"]]
            top = it["y"] - (PPT_BASELINE["k_size"] * size + PPT_BASELINE["k_lead"] * (lh - size))
            h = len(it["lines"]) * lh
            paras = "".join(_para(l, size, it["color"], it["bold"], algn, lh) for l in it["lines"])
            body = ('<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" rtlCol="0">'
                    '<a:noAutofit/></a:bodyPr><a:lstStyle/>%s</p:txBody>' % paras)
            o.append('<p:sp><p:nvSpPr><p:cNvPr id="%d" name="%s"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
                     '<p:spPr><a:xfrm><a:off x="%s" y="%s"/><a:ext cx="%s" cy="%s"/></a:xfrm>'
                     '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>%s</p:sp>' % (
                         ids.next(), escape(it["name"], {'"': "&quot;"}), _e(x0), _e(top), _e(w), _e(h), body))
    return "".join(o)


_THEME = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="LWFA figure"><a:themeElements>
<a:clrScheme name="LWFA"><a:dk1><a:srgbClr val="0B0B0B"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="3A3936"/></a:dk2><a:lt2><a:srgbClr val="F7F6F2"/></a:lt2>
<a:accent1><a:srgbClr val="1D5AA6"/></a:accent1><a:accent2><a:srgbClr val="0F8A5F"/></a:accent2>
<a:accent3><a:srgbClr val="D4581F"/></a:accent3><a:accent4><a:srgbClr val="C62F2F"/></a:accent4>
<a:accent5><a:srgbClr val="4A3AA7"/></a:accent5><a:accent6><a:srgbClr val="B67B00"/></a:accent6>
<a:hlink><a:srgbClr val="1D5AA6"/></a:hlink><a:folHlink><a:srgbClr val="4A3AA7"/></a:folHlink></a:clrScheme>
<a:fontScheme name="Arial"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
<a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
<a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
<a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>
<a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
<a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements>
<a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"""

_EMPTY_TREE = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
               '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/>'
               '<a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')

_LVL = ('<a:lvl1pPr marL="0" algn="l" defTabSz="914400"><a:defRPr sz="1000"><a:solidFill><a:schemeClr val="tx1"/>'
        '</a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>')


def to_pptx(figs, path, title="LWFA figure", notes=None):
    """figs: list of Fig with identical w, h (one slide each)."""
    W, H = figs[0].w, figs[0].h
    for f in figs:
        assert (f.w, f.h) == (W, H), "all slides share one slide size"
    hdr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    files = {}
    n = len(figs)
    ct = ['<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
          '<Default Extension="xml" ContentType="application/xml"/>',
          '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
          '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
          '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
          '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
          '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>',
          '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>',
          '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>',
          '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
          '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>']
    for i in range(n):
        ct.append('<Override PartName="/ppt/slides/slide%d.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' % (i + 1))
    ct.append("</Types>")
    files["[Content_Types].xml"] = hdr + "".join(ct)
    files["_rels/.rels"] = hdr + (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
        '</Relationships>')
    files["docProps/core.xml"] = hdr + (
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        '<dc:title>%s</dc:title><dc:creator>LWFA</dc:creator></cp:coreProperties>' % escape(title))
    files["docProps/app.xml"] = hdr + (
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
        'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
        '<Application>Microsoft Office PowerPoint</Application><Slides>%d</Slides></Properties>' % n)
    rels = ['<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>']
    sld_ids = ""
    for i in range(n):
        rels.append('<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide%d.xml"/>' % (i + 2, i + 1))
        sld_ids += '<p:sldId id="%d" r:id="rId%d"/>' % (256 + i, i + 2)
    k = n + 2
    for typ, tgt in (("presProps", "presProps.xml"), ("viewProps", "viewProps.xml"),
                     ("theme", "theme/theme1.xml"), ("tableStyles", "tableStyles.xml")):
        rels.append('<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/%s" Target="%s"/>' % (k, typ, tgt))
        k += 1
    rels.append("</Relationships>")
    files["ppt/_rels/presentation.xml.rels"] = hdr + "".join(rels)
    files["ppt/presentation.xml"] = hdr + (
        '<p:presentation %s saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/>'
        '</p:sldMasterIdLst><p:sldIdLst>%s</p:sldIdLst><p:sldSz cx="%s" cy="%s"/><p:notesSz cx="6858000" cy="9144000"/>'
        '<p:defaultTextStyle>%s</p:defaultTextStyle></p:presentation>' % (NS, sld_ids, _e(W), _e(H), _LVL))
    files["ppt/presProps.xml"] = hdr + '<p:presentationPr %s/>' % NS
    files["ppt/viewProps.xml"] = hdr + (
        '<p:viewPr %s><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr>'
        '<p:gridSpacing cx="45720" cy="45720"/></p:viewPr>' % NS)
    files["ppt/tableStyles.xml"] = hdr + (
        '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>')
    files["ppt/theme/theme1.xml"] = _THEME
    files["ppt/slideMasters/slideMaster1.xml"] = hdr + (
        '<p:sldMaster %s><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/>'
        '</p:bgPr></p:bg><p:spTree>%s</p:spTree></p:cSld>'
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
        'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
        '<p:txStyles><p:titleStyle>%s</p:titleStyle><p:bodyStyle>%s</p:bodyStyle><p:otherStyle>%s</p:otherStyle>'
        '</p:txStyles></p:sldMaster>' % (NS, _EMPTY_TREE, _LVL, _LVL, _LVL))
    files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = hdr + (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'
        '</Relationships>')
    files["ppt/slideLayouts/slideLayout1.xml"] = hdr + (
        '<p:sldLayout %s type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>%s</p:spTree></p:cSld>'
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>' % (NS, _EMPTY_TREE))
    files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = hdr + (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'
        '</Relationships>')
    for i, f in enumerate(figs):
        ids = _Ids()
        body = _shapes_xml(f.items, ids)
        files["ppt/slides/slide%d.xml" % (i + 1)] = hdr + (
            '<p:sld %s><p:cSld name="%s"><p:spTree>%s%s</p:spTree></p:cSld>'
            '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>' % (
                NS, escape(f.title, {'"': "&quot;"}), _EMPTY_TREE, body))
        files["ppt/slides/_rels/slide%d.xml.rels" % (i + 1)] = hdr + (
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
            '</Relationships>')
    order = ["[Content_Types].xml", "_rels/.rels"] + sorted(k for k in files if k not in ("[Content_Types].xml", "_rels/.rels"))
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name in order:
            zi = zipfile.ZipInfo(name, date_time=(2026, 10, 16, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, files[name])
