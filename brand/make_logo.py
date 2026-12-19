"""Ai4Sex / Ai4Live 品牌 Logo 生成器:文字转成路径(不依赖字体),输出 SVG + PNG。"""
import os, glob
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import cairosvg

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out"); os.makedirs(OUT, exist_ok=True)
F = lambda pat: glob.glob(os.path.join(HERE, "fonts", "**", pat), recursive=True)[0]
SANS = TTFont(F("poppins-latin-800-normal.woff2"))
SERIF = TTFont(F("playfair-display-latin-900-italic.woff2"))


def text_path(font, text, size, x, y, track=0.0):
    """文字 → SVG path;返回 (d, 宽度)"""
    gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font["head"].unitsPerEm; s = size / upm
    pen = SVGPathPen(gs); cx = x
    for ch in text:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(pen, (s, 0, 0, -s, cx, y)))
        cx += font["hmtx"][g][0] * s + track * size
    return pen.getCommands(), cx - x - track * size


def text_bounds(font, text, size):
    gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font["head"].unitsPerEm; s = size / upm
    bp = BoundsPen(gs); cx = 0
    for ch in text:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(bp, (s, 0, 0, -s, cx, 0)))
        cx += font["hmtx"][g][0] * s
    return bp.bounds  # xmin, ymin, xmax, ymax(y 向下为正)


# ---------- 图形:微张的双唇 + AI 星光 / 直播红点 ----------
UPPER = "M26 100 C42 82 58 58 80 55 C91 54 96 63 100 70 C104 63 109 54 120 55 C142 58 158 82 174 100 C152 104 126 96 100 104 C74 96 48 104 26 100 Z"
LOWER = "M30 104 C52 110 76 104 100 112 C124 104 148 110 170 104 C160 142 130 160 100 160 C70 160 40 142 30 104 Z"
MOUTH = "M30 101 C52 104 76 98 100 106 C124 98 148 104 170 101 C150 108 126 106 100 113 C74 106 50 108 30 101 Z"
SPARK = "M162 30 C164 44 166 46 180 48 C166 50 164 52 162 66 C160 52 158 50 144 48 C158 46 160 44 162 30 Z"
SPARK2 = "M182 70 C183 76 184 77 190 78 C184 79 183 80 182 86 C181 80 180 79 174 78 C180 77 181 76 182 70 Z"

THEMES = {
    "sex": {"a": "#ff4f9a", "b": "#d12bd8", "c": "#7b3cff", "lo_a": "#ff2e7a", "lo_b": "#8f2cf5"},
    "live": {"a": "#ff5a7a", "b": "#ff3b5c", "c": "#ff8a3d", "lo_a": "#ff2d55", "lo_b": "#ff6a2a"},
}


def defs(p, t):
    return f'''<defs>
<linearGradient id="{p}u" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{t['a']}"/><stop offset=".55" stop-color="{t['b']}"/><stop offset="1" stop-color="{t['c']}"/></linearGradient>
<linearGradient id="{p}l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{t['lo_a']}"/><stop offset="1" stop-color="{t['lo_b']}"/></linearGradient>
<linearGradient id="{p}w" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="{t['a']}"/><stop offset=".5" stop-color="{t['b']}"/><stop offset="1" stop-color="{t['c']}"/></linearGradient>
<radialGradient id="{p}bg" cx=".35" cy=".25" r="1"><stop offset="0" stop-color="#2a0f24"/><stop offset="1" stop-color="#0d0610"/></radialGradient>
</defs>'''


def mark(p, kind, light=False):
    """嘴唇图形(200×200 坐标)"""
    g = [f'<path d="{MOUTH}" fill="#1a0714"/>',
         f'<path d="{UPPER}" fill="url(#{p}u)"/>',
         f'<path d="{LOWER}" fill="url(#{p}l)"/>',
         # 高光:下唇一抹、上唇两点
         '<ellipse cx="88" cy="134" rx="24" ry="7" transform="rotate(-6 88 134)" fill="#fff" opacity=".26"/>',
         '<ellipse cx="78" cy="72" rx="10" ry="4" transform="rotate(-22 78 72)" fill="#fff" opacity=".32"/>',
         '<ellipse cx="124" cy="69" rx="7" ry="3" transform="rotate(18 124 69)" fill="#fff" opacity=".22"/>']
    if kind == "sex":
        g += [f'<path d="{SPARK}" fill="{"url(#" + p + "u)" if light else "#ffe3f1"}"/>', f'<path d="{SPARK2}" fill="{"url(#" + p + "u)" if light else "#ffc2e0"}" opacity=".85"/>']
    else:  # 直播:红点 + 信号弧线
        g += ['<circle cx="164" cy="46" r="13" fill="#ff1f3d" stroke="#fff" stroke-width="5"/>',
              f'<path d="M184 30 A26 26 0 0 1 186 62" fill="none" stroke="{"#ff3b5c" if light else "#ffd0d8"}" stroke-width="5" stroke-linecap="round"/>',
              f'<path d="M144 26 A26 26 0 0 0 140 62" fill="none" stroke="{"#ff3b5c" if light else "#ffd0d8"}" stroke-width="5" stroke-linecap="round" opacity=".7"/>']
    return "\n".join(g)


def icon_svg(kind, bg=True, size=512):
    p = f"i{kind}"; t = THEMES[kind]
    body = f'<g transform="translate(14 22) scale(.86)">{mark(p, kind)}</g>'
    back = f'<rect width="200" height="200" rx="46" fill="url(#{p}bg)"/><rect x="2" y="2" width="196" height="196" rx="44" fill="none" stroke="{t["b"]}" stroke-opacity=".35" stroke-width="2"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="{size}" height="{size}">{defs(p, t)}{back}{body}</svg>'


def logo_svg(kind, light=False, tag=False):
    """横版:图形 + 字。kind=sex → Ai4Sex;kind=live → Ai4Live(带 LIVE 小标)"""
    p = f"l{kind}{'L' if light else 'D'}"; t = THEMES[kind]
    H = 120; base = 86
    word2 = "Sex" if kind == "sex" else "Live"
    ink = "#1d0f1c" if light else "#ffffff"
    x0 = 132
    d_ai, w_ai = text_path(SANS, "Ai", 70, x0, base, -0.01)
    d_4, w_4 = text_path(SANS, "4", 70, x0 + w_ai + 2, base)
    d_w, w_w = text_path(SERIF, word2, 82, x0 + w_ai + w_4 + 8, base + 2)
    W = x0 + w_ai + w_4 + 8 + w_w + 14
    extra = ""
    if tag:
        d_tag, _ = text_path(SANS, "18+", 16, W - 4, 32)
        extra += f'<path d="{d_tag}" fill="{t["b"]}"/>'; W += 34
    four = t["b"] if not light else t["lo_a"]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H}" width="{W:.0f}" height="{H}">{defs(p, t)}'
            f'<g transform="translate(0 -8) scale(.66)">{mark(p, kind, light)}</g>'
            f'<path d="{d_ai}" fill="{ink}"/><path d="{d_4}" fill="{four}"/><path d="{d_w}" fill="url(#{p}w)"/>{extra}</svg>')


def save(name, svg):
    with open(os.path.join(OUT, name), "w") as f: f.write(svg)


def png(svg, name, w, h=None):
    cairosvg.svg2png(bytestring=svg.encode(), write_to=os.path.join(OUT, name), output_width=w, output_height=h)


if __name__ == "__main__":
    for kind, brand in (("sex", "ai4sex"), ("live", "ai4live")):
        save(f"{brand}-logo.svg", logo_svg(kind))
        save(f"{brand}-logo-light.svg", logo_svg(kind, light=True))
        save(f"{brand}-icon.svg", icon_svg(kind))
        save(f"{brand}-mark.svg", icon_svg(kind, bg=False))
        for s in (16, 32, 48, 180, 192, 512):
            png(icon_svg(kind), f"{brand}-icon-{s}.png", s, s)
        png(icon_svg(kind), f"{brand}-telegram-avatar-640.png", 640, 640)
        png(logo_svg(kind), f"{brand}-logo@2x.png", None, 240)
    # favicon.ico(16/32/48)
    from PIL import Image
    imgs = [Image.open(os.path.join(OUT, f"ai4sex-icon-{s}.png")) for s in (16, 32, 48)]
    imgs[2].save(os.path.join(OUT, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
    # 分享卡片 1200×630
    logo = logo_svg("sex")
    import re
    lw = float(re.search(r'viewBox="0 0 ([\d.]+) 120"', logo).group(1))
    inner = logo.split(">", 1)[1].rsplit("</svg>", 1)[0]
    sc = 760 / lw
    og = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">'
          f'<defs><radialGradient id="ogbg" cx=".3" cy=".2" r="1.1"><stop offset="0" stop-color="#3a0f32"/><stop offset=".6" stop-color="#140818"/><stop offset="1" stop-color="#0a050c"/></radialGradient></defs>'
          f'<rect width="1200" height="630" fill="url(#ogbg)"/>'
          f'<g transform="translate({(1200 - 760) / 2:.0f} 200) scale({sc:.4f})">{inner}</g>'
          f'<path d="{text_path(SANS, "YOUR AI COMPANION  ·  18+", 26, 0, 0, 0.12)[0]}" transform="translate({(1200 - text_bounds(SANS, "YOUR AI COMPANION  ·  18+", 26)[2] * 1.12) / 2 + 10:.0f} 430)" fill="#f7c6de" opacity=".85"/>'
          f'</svg>')
    save("og-image.svg", og); png(og, "og-image.png", 1200, 630)
    print("ok", sorted(os.listdir(OUT)))
