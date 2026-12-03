#!/usr/bin/env python3
"""Gambar 3 LWFA: (a) waktu replay dan T3 terhadap jumlah blok, (b) byte blok per transaksi.

Hanya pustaka standar Python 3 (diuji pada 3.11). Membaca empat berkas
keluaran analisis A2/A3 dari arsip lab hasil_final_lab_20261008.zip, memeriksa
hash dan angka kuncinya, lalu menulis SVG versi Indonesia dan Inggris serta
tabel angka yang diplot.

Pemakaian: python3 plot_gambar3.py DIR_INPUT DIR_OUTPUT
Keluar 0 bila semua pemeriksaan lulus, 2 bila ada yang gagal.
"""
import csv, hashlib, json, math, os, sys

EXPECTED_SHA256 = {
    'snapshots.csv': '8745ddedabaa599bca3778f90fa83299ba30649454670172680a6aa67293eb49',
    'rows.csv': '9c32663e775edd050f4b2347aff6328c787c786fb12916fdcef8e3a48d7f1706',
    'fits.json': '0960225a84e47981801a397c061f8bd03daf09cea6077136a7c6fe45ccbfb90e',
    'blocks.csv': '57a5fee08e42d23ca79b162e8a651b062984b818fbc5d0318c9749d72542bf84',
}
CAMPAIGN_PREFIX = 'SR-pc20261002T014736'
COMPONENTS = ['certificates', 'signatures', 'request_args', 'write_values', 'write_keys',
              'reads', 'response_payload', 'events', 'config', 'framing_other']
OTHER = ['signatures', 'write_keys', 'reads', 'response_payload', 'events', 'config', 'framing_other']

# Warna: urutan kategorikal tervalidasi (skrip validate_palette, latar putih).
C_REPLAY, C_T3 = '#2a78d6', '#eb6834'
C_CERT, C_WV, C_ARGS, C_OTHER = '#4a3aa7', '#1baf7a', '#eda100', '#898781'
C_HATCH = '#0b6b48'
INK, INK2, GRID, AXIS = '#0b0b0b', '#52514e', '#e1e0d9', '#898781'
FONT = "'Liberation Sans', Arial, Helvetica, sans-serif"

LABELS = {
    'id': {
        'dec': ',',
        'a_x': 'Jumlah blok yang di-replay',
        'a_y': 'Waktu (ms)',
        'leg_replay': 'Replay dan ekstraksi identitas (median, Q1–Q3)',
        'leg_t3': 'Pemeriksaan T3 (median per asesmen)',
        'leg_fit': 'OLS replay dan CI 95%',
        'b_x': 'Rata-rata byte blok per transaksi (kB)',
        'all': 'Semua transaksi',
        'leg_cert': 'Sertifikat X.509',
        'leg_wv': 'Nilai write-set',
        'leg_dup': 'Salinan nilai ganda',
        'leg_args': 'Argumen chaincode',
        'leg_other': 'Lainnya',
        'title': 'Gambar 3. Waktu verifikasi terhadap jumlah blok dan byte blok per transaksi',
    },
    'en': {
        'dec': '.',
        'a_x': 'Blocks replayed',
        'a_y': 'Time (ms)',
        'leg_replay': 'Replay and identity extraction (median, Q1–Q3)',
        'leg_t3': 'T3 check (median per assessment)',
        'leg_fit': 'Replay OLS fit and 95% CI',
        'b_x': 'Mean block bytes per transaction (kB)',
        'all': 'All transactions',
        'leg_cert': 'X.509 certificates',
        'leg_wv': 'Write-set values',
        'leg_dup': 'Duplicate value copies',
        'leg_args': 'Chaincode arguments',
        'leg_other': 'Other',
        'title': 'Figure 3. Verification time versus block count and block bytes per transaction',
    },
}

FAILS = []


def check(cond, msg):
    print(('LULUS  ' if cond else 'GAGAL  ') + msg)
    if not cond:
        FAILS.append(msg)


def close(a, b, tol):
    return abs(a - b) <= tol


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 16), b''):
            h.update(chunk)
    return h.hexdigest()


def ols(xs, ys):
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    b = sxy / sxx
    a = my - b * mx
    rss = sum((y - a - b * x) ** 2 for x, y in zip(xs, ys))
    s = math.sqrt(rss / (n - 2))
    return {'n': n, 'slope': b, 'intercept': a, 'mx': mx, 'sxx': sxx, 's': s}


def num(v, dec, nd=1):
    return f'{v:.{nd}f}'.replace('.', dec)


def esc(t):
    return t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def text(x, y, t, size=8, anchor='start', weight='normal', fill=INK, rotate=None):
    tr = f' transform="rotate({rotate} {x:.2f} {y:.2f})"' if rotate is not None else ''
    return (f'<text x="{x:.2f}" y="{y:.2f}" font-size="{size}" text-anchor="{anchor}" '
            f'font-weight="{weight}" fill="{fill}"{tr}>{esc(t)}</text>')


def load(indir):
    for name, want in EXPECTED_SHA256.items():
        got = sha256(os.path.join(indir, name))
        check(got == want, f'SHA-256 {name} = {got[:12]}… sesuai arsip lab 20261008')
    with open(os.path.join(indir, 'fits.json'), encoding='utf-8') as f:
        fits = json.load(f)
    with open(os.path.join(indir, 'snapshots.csv'), newline='', encoding='utf-8') as f:
        snaps = list(csv.DictReader(f))
    with open(os.path.join(indir, 'rows.csv'), newline='', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    with open(os.path.join(indir, 'blocks.csv'), newline='', encoding='utf-8') as f:
        blocks = [r for r in csv.DictReader(f) if r['casePrefix'] == CAMPAIGN_PREFIX]
    return fits, snaps, rows, blocks


def analyse(fits, snaps, rows, blocks):
    # Panel (a)
    check(len(snaps) == 24 and len(rows) == 37, f'A2: {len(snaps)} snapshot, {len(rows)} asesmen')
    xs = [int(s['blocksReplayed']) for s in snaps]
    ys = [float(s['replay_median_ms']) for s in snaps]
    check(min(xs) == 44 and max(xs) == 400, f'A2: rentang blok {min(xs)}–{max(xs)}')
    fr = fits['fits']['replay_vs_blocksReplayed']
    o = ols(xs, ys)
    check(close(o['slope'], fr['slope'], 1e-8) and close(o['intercept'], fr['intercept'], 1e-6),
          f'A2: OLS replay dihitung ulang {o["slope"]:.4f} ms/blok, intercept {o["intercept"]:.3f} (sama dengan fits.json)')
    t = fr['tQuantile975']

    def band(x):
        se = o['s'] * math.sqrt(1 / o['n'] + (x - o['mx']) ** 2 / o['sxx'])
        yhat = o['intercept'] + o['slope'] * x
        return yhat, yhat - t * se, yhat + t * se

    for end in fr['atObservedEnds']:
        yhat, lo, hi = band(end['blocksReplayed'])
        check(close(yhat, end['fitted_ms'], 1e-6) and close(lo, end['meanCI95_ms'][0], 1e-6)
              and close(hi, end['meanCI95_ms'][1], 1e-6),
              f'A2: pita CI 95% di {end["blocksReplayed"]} blok = {lo:.2f}–{hi:.2f} ms (sama dengan fits.json)')
    seSlope = o['s'] / math.sqrt(o['sxx'])
    check(close(o['slope'] - t * seSlope, fr['slopeCI95'][0], 1e-8) and close(o['slope'] + t * seSlope, fr['slopeCI95'][1], 1e-8),
          f'A2: CI kemiringan {o["slope"] - t * seSlope:.3f}–{o["slope"] + t * seSlope:.3f} ms/blok')
    tx = [int(r['blocksReplayed']) for r in rows]
    ty = [float(r['T3_median_ms']) for r in rows]
    o3 = ols(tx, ty)
    f3 = fits['fits']['T3_vs_blocksReplayed']
    check(close(o3['slope'], f3['slope'], 1e-8), f'A2: kemiringan T3 dihitung ulang {o3["slope"]:.4f} ms/blok (sama dengan fits.json)')
    med = sorted(ty)[len(ty) // 2]
    check(close(med, 115.52, 0.005), f'A2: median T3 antar-asesmen {med:.2f} ms (Tabel 7: 115,52)')
    s400 = [r for r in rows if int(r['blocksReplayed']) == 400]
    if s400:
        r = s400[0]
        tot = float(r['replay_median_ms']) + float(r['T3_median_ms'])
        check(close(tot, 213.8, 0.05), f'A2: 400 blok, replay {float(r["replay_median_ms"]):.1f} + T3 {float(r["T3_median_ms"]):.1f} = {tot:.1f} ms')
    pa = {
        'replay': [{'snapshot': s['snapshotKey'], 'blocks': int(s['blocksReplayed']), 'median_ms': float(s['replay_median_ms']),
                    'q1_ms': float(s['replay_q1_ms']), 'q3_ms': float(s['replay_q3_ms'])} for s in snaps],
        't3': [{'row': r['rowID'], 'blocks': int(r['blocksReplayed']), 'median_ms': float(r['T3_median_ms'])} for r in rows],
        'fit': {'slope': o['slope'], 'intercept': o['intercept'], 'slopeCI95': [o['slope'] - t * seSlope, o['slope'] + t * seSlope],
                'r2': fr['r2'], 'band': [dict(zip(('blocks', 'fit_ms', 'lo_ms', 'hi_ms'), (x, *band(x)))) for x in range(44, 401, 4)]},
    }
    # Panel (b)
    check(len(blocks) == 374, f'A3: {len(blocks)} transaksi kampanye')
    check(all(sum(int(b[c]) for c in COMPONENTS) == int(b['fileBytes']) for b in blocks),
          'A3: komponen menjumlah tepat ke byte berkas blok pada setiap transaksi')
    check(all(int(b['duplicateValueBytesExtraCopies']) <= int(b['write_values']) for b in blocks),
          'A3: salinan nilai ganda adalah bagian dari nilai write-set')
    tot = sum(int(b['fileBytes']) for b in blocks)
    check(close(tot / len(blocks) / 1000, 15.19, 0.005), f'A3: rata-rata {tot / len(blocks) / 1000:.2f} kB per transaksi')
    shw = sum(int(b['write_values']) for b in blocks) / tot
    shc = sum(int(b['certificates']) for b in blocks) / tot
    check(close(shw, 0.342, 0.0005) and close(shc, 0.325, 0.0005), f'A3: porsi write-set {shw:.1%}, sertifikat {shc:.1%}')
    mn, mx = min(int(b['fileBytes']) for b in blocks), max(int(b['fileBytes']) for b in blocks)
    check(mn == 10415 and mx == 32369, f'A3: rentang {mn / 1000:.1f}–{mx / 1000:.1f} kB')
    dup = [int(b['duplicateValueBytesExtraCopies']) for b in blocks]
    check(sum(dup) == 460656 and sum(1 for d in dup if d) == 207, f'A3: salinan ganda {sum(dup)} B pada {sum(1 for d in dup if d)} transaksi')

    def group(bs, name):
        n = len(bs)
        m = lambda cs: sum(int(b[c]) for b in bs for c in cs) / n / 1000
        return {'name': name, 'n': n, 'cert_kB': m(['certificates']), 'wv_kB': m(['write_values']),
                'dup_kB': m(['duplicateValueBytesExtraCopies']), 'args_kB': m(['request_args']),
                'other_kB': m(OTHER), 'total_kB': m(['fileBytes'])}

    groups = {}
    for b in blocks:
        groups.setdefault(b['function'].split(':')[-1], []).append(b)
    ops = sorted((group(v, k) for k, v in groups.items()), key=lambda g: -g['total_kB'])
    pb = [group(blocks, '__all__')] + ops
    for g in pb:
        s = g['cert_kB'] + g['wv_kB'] + g['args_kB'] + g['other_kB']
        check(close(s, g['total_kB'], 1e-9), f'A3: {g["name"]} n={g["n"]} segmen {s:.2f} = total {g["total_kB"]:.2f} kB')
    return pa, pb


def svg_figure(pa, pb, lang):
    L = LABELS[lang]
    dec = L['dec']
    W, H = 516.0, 196.0  # pt; lebar dua kolom IEEE (7,16 in)
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}pt" height="{H}pt" viewBox="0 0 {W} {H}" '
           f'font-family="{FONT}" role="img"><title>{esc(L["title"])}</title>',
           '<defs><pattern id="hatch" width="2.4" height="2.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           f'<rect width="2.4" height="2.4" fill="{C_WV}"/><line x1="0" y1="0" x2="0" y2="2.4" stroke="{C_HATCH}" stroke-width="0.9"/></pattern></defs>',
           f'<rect width="{W}" height="{H}" fill="#ffffff"/>']

    # ---------- panel (a)
    x0, x1, y0, y1 = 34.0, 244.0, 40.0, 158.0  # area plot (y0 atas, y1 bawah)
    XMAX, YMAX = 420.0, 225.0
    X = lambda v: x0 + (x1 - x0) * v / XMAX
    Y = lambda v: y1 - (y1 - y0) * v / YMAX
    out.append(text(0, 9, '(a)', 9, weight='bold'))
    # legenda di atas area plot
    ly = 9
    out.append(f'<line x1="{20:.2f}" y1="{ly - 6:.2f}" x2="{20:.2f}" y2="{ly + 0.5:.2f}" stroke="{C_REPLAY}" stroke-width="0.75"/>')
    out.append(f'<circle cx="20" cy="{ly - 2.75:.2f}" r="2.2" fill="{C_REPLAY}" stroke="#ffffff" stroke-width="0.6"/>')
    out.append(text(26, ly, L['leg_replay'], 8))
    ly2 = 20
    out.append(tri(20, ly2 - 2.75, C_T3))
    out.append(text(26, ly2, L['leg_t3'], 8))
    ly3 = 31
    out.append(f'<rect x="14" y="{ly3 - 5.5:.2f}" width="12" height="5.5" fill="{C_REPLAY}" fill-opacity="0.16"/>')
    out.append(f'<line x1="14" y1="{ly3 - 2.75:.2f}" x2="26" y2="{ly3 - 2.75:.2f}" stroke="{C_REPLAY}" stroke-width="1.2"/>')
    out.append(text(30, ly3, L['leg_fit'], 8))
    # grid dan sumbu
    for v in (0, 50, 100, 150, 200):
        out.append(f'<line x1="{x0:.2f}" y1="{Y(v):.2f}" x2="{x1:.2f}" y2="{Y(v):.2f}" stroke="{GRID if v else AXIS}" stroke-width="{0.5 if v else 0.6}"/>')
        out.append(text(x0 - 3, Y(v) + 2.8, str(v), 8, 'end', fill=INK2))
    for v in (0, 100, 200, 300, 400):
        out.append(f'<line x1="{X(v):.2f}" y1="{y1:.2f}" x2="{X(v):.2f}" y2="{y1 + 2.5:.2f}" stroke="{AXIS}" stroke-width="0.6"/>')
        out.append(text(X(v), y1 + 11, str(v), 8, 'middle', fill=INK2))
    out.append(text((x0 + x1) / 2, y1 + 23, L['a_x'], 8, 'middle'))
    out.append(text(9, (y0 + y1) / 2, L['a_y'], 8, 'middle', rotate=-90))
    # pita CI dan garis OLS (hanya dalam rentang teramati)
    bd = pa['fit']['band']
    poly = ' '.join(f'{X(p["blocks"]):.2f},{Y(p["hi_ms"]):.2f}' for p in bd) + ' ' + \
           ' '.join(f'{X(p["blocks"]):.2f},{Y(p["lo_ms"]):.2f}' for p in reversed(bd))
    out.append(f'<polygon points="{poly}" fill="{C_REPLAY}" fill-opacity="0.16" stroke="none"/>')
    f0, fN = bd[0], bd[-1]
    out.append(f'<line x1="{X(f0["blocks"]):.2f}" y1="{Y(f0["fit_ms"]):.2f}" x2="{X(fN["blocks"]):.2f}" y2="{Y(fN["fit_ms"]):.2f}" '
               f'stroke="{C_REPLAY}" stroke-width="1.2" stroke-linecap="round"/>')
    for p in pa['replay']:
        out.append(f'<line x1="{X(p["blocks"]):.2f}" y1="{Y(p["q1_ms"]):.2f}" x2="{X(p["blocks"]):.2f}" y2="{Y(p["q3_ms"]):.2f}" '
                   f'stroke="{C_REPLAY}" stroke-width="0.75"/>')
    for p in pa['replay']:
        out.append(f'<circle cx="{X(p["blocks"]):.2f}" cy="{Y(p["median_ms"]):.2f}" r="2.2" fill="{C_REPLAY}" stroke="#ffffff" stroke-width="0.6"/>')
    for p in pa['t3']:
        out.append(tri(X(p['blocks']), Y(p['median_ms']), C_T3))

    # ---------- panel (b)
    bx0, bx1 = 360.0, 500.0
    KMAX = 35.0
    BX = lambda v: bx0 + (bx1 - bx0) * v / KMAX
    out.append(text(264, 9, '(b)', 9, weight='bold'))
    # legenda tiga baris, urut seperti segmen dari kiri ke kanan
    legend = [[(C_CERT, L['leg_cert']), (C_WV, L['leg_wv'])],
              [('url(#hatch)', L['leg_dup']), (C_ARGS, L['leg_args'])],
              [(C_OTHER, L['leg_other'])]]
    for row_y, items in zip((9, 20, 31), legend):
        for (col, lab), x in zip(items, (284.0, 392.0)):
            out.append(f'<rect x="{x:.2f}" y="{row_y - 6.2:.2f}" width="7" height="7" fill="{col}"/>')
            out.append(text(x + 10, row_y, lab, 8))
    # baris
    rowsb = pb
    top, pitch, th = 40.0, 12.6, 8.0
    ycur = top
    ys = []
    for i, g in enumerate(rowsb):
        ys.append(ycur)
        ycur += pitch + (4.0 if i == 0 else 0.0)
    ybot = ys[-1] + th + 4.0
    for v in (0, 10, 20, 30):
        out.append(f'<line x1="{BX(v):.2f}" y1="{top - 3:.2f}" x2="{BX(v):.2f}" y2="{ybot:.2f}" stroke="{GRID if v else AXIS}" stroke-width="{0.5 if v else 0.6}"/>')
        out.append(text(BX(v), ybot + 9, str(v), 8, 'middle', fill=INK2))
    out.append(text((bx0 + bx1) / 2, ybot + 21, L['b_x'], 8, 'middle'))
    gap = 0.8
    for g, yy in zip(rowsb, ys):
        name = L['all'] if g['name'] == '__all__' else g['name']
        out.append(text(bx0 - 4, yy + th - 1.4, f'{name} ({g["n"]})', 8, 'end', weight='bold' if g['name'] == '__all__' else 'normal'))
        segs = [(g['cert_kB'], C_CERT), (g['wv_kB'], C_WV), (g['args_kB'], C_ARGS), (g['other_kB'], C_OTHER)]
        acc = 0.0
        for k, (val, col) in enumerate(segs):
            xa, xb = BX(acc), BX(acc + val)
            last = k == len(segs) - 1
            xb_draw = xb if last else xb - gap
            if last:
                r = 1.2
                out.append(f'<path d="M{xa:.2f},{yy:.2f} H{xb_draw - r:.2f} Q{xb_draw:.2f},{yy:.2f} {xb_draw:.2f},{yy + r:.2f} '
                           f'V{yy + th - r:.2f} Q{xb_draw:.2f},{yy + th:.2f} {xb_draw - r:.2f},{yy + th:.2f} H{xa:.2f} Z" fill="{col}"/>')
            else:
                out.append(f'<rect x="{xa:.2f}" y="{yy:.2f}" width="{max(xb_draw - xa, 0):.2f}" height="{th}" fill="{col}"/>')
            if col == C_WV and g['dup_kB'] > 0:
                xd = BX(acc + val - g['dup_kB'])
                out.append(f'<rect x="{xd:.2f}" y="{yy:.2f}" width="{max(xb_draw - xd, 0):.2f}" height="{th}" fill="url(#hatch)"/>')
            acc += val
        out.append(text(BX(acc) + 3, yy + th - 1.4, num(g['total_kB'], dec), 8, fill=INK2))
    out.append('</svg>')
    return '\n'.join(o for o in out if o)


def tri(cx, cy, col, s=2.9):
    pts = f'{cx:.2f},{cy - s:.2f} {cx + s * 0.95:.2f},{cy + s * 0.65:.2f} {cx - s * 0.95:.2f},{cy + s * 0.65:.2f}'
    return f'<polygon points="{pts}" fill="none" stroke="{col}" stroke-width="0.85" stroke-linejoin="round"/>'


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    indir, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)
    fits, snaps, rows, blocks = load(indir)
    pa, pb = analyse(fits, snaps, rows, blocks)
    for lang in ('id', 'en'):
        with open(os.path.join(outdir, f'gambar3_{lang}.svg'), 'w', encoding='utf-8') as f:
            f.write(svg_figure(pa, pb, lang))
    with open(os.path.join(outdir, 'angka_gambar3a.csv'), 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['seri', 'unit', 'jumlah_blok', 'median_ms', 'q1_ms', 'q3_ms'])
        for p in pa['replay']:
            w.writerow(['replay', p['snapshot'], p['blocks'], f'{p["median_ms"]:.6f}', f'{p["q1_ms"]:.6f}', f'{p["q3_ms"]:.6f}'])
        for p in pa['t3']:
            w.writerow(['T3', p['row'], p['blocks'], f'{p["median_ms"]:.6f}', '', ''])
    with open(os.path.join(outdir, 'angka_gambar3b.csv'), 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['operasi', 'n_tx', 'sertifikat_kB', 'nilai_write_set_kB', 'di_antaranya_salinan_ganda_kB', 'argumen_kB', 'lainnya_kB', 'total_kB'])
        for g in pb:
            w.writerow([('SEMUA' if g['name'] == '__all__' else g['name']), g['n']] +
                       [f'{g[k]:.4f}' for k in ('cert_kB', 'wv_kB', 'dup_kB', 'args_kB', 'other_kB', 'total_kB')])
    with open(os.path.join(outdir, 'garis_ols_gambar3a.json'), 'w', encoding='utf-8') as f:
        json.dump(pa['fit'], f, indent=1)
    print(f'\nSTATUS: {"LULUS" if not FAILS else "GAGAL (" + str(len(FAILS)) + ")"}; keluaran di {outdir}')
    return 0 if not FAILS else 2


if __name__ == '__main__':
    sys.exit(main())
