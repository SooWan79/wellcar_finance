#!/usr/bin/env python3
"""매뉴얼(docs/guide.html) 그림 만들기.

PC 두 대 모의 시험(tests/twopc, CLAUDE.md '시험 방법')에서 찍은 화면을 받아
번호 표시를 그리고 크기를 줄여 docs/img/*.webp 로 저장합니다. 그다음 tools/manual/inline.py 로
guide.html 안의 그림을 바꿔 넣습니다.

  python3 tools/manual/make_images.py <shots 폴더> <figs 폴더> docs/img

필요: Pillow(WebP 지원), 나눔고딕 글꼴(fonts-nanum).
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

shots, figs, out = (Path(a) for a in sys.argv[1:4])
out.mkdir(parents=True, exist_ok=True)
FONT = "/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf"


def save(img, name, width=None, lossless=False):
    img = img.convert("RGB")
    if width and img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    p = out / f"{name}.webp"
    if lossless:
        img.save(p, "WEBP", lossless=True, method=6)
    else:
        img.save(p, "WEBP", quality=84, method=6)
    print(f"{p.name:28s} {img.width}x{img.height} {p.stat().st_size // 1024}KB")


def callouts(png, boxes_json, marks, name, width=1400):
    """marks: [(글자, 상자 이름, 위치)] 위치 = 'tl'(왼쪽 위) | 'tr'(오른쪽 위) | 'b'(아래 가운데)."""
    img = Image.open(png).convert("RGB")
    boxes = json.loads(Path(boxes_json).read_text())
    s = 2  # 캡처 배율(deviceScaleFactor)
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(FONT, 34)
    r = 30
    for ch, key, where in marks:
        b = boxes[key]
        x, y, w, h = b["x"] * s, b["y"] * s, b["w"] * s, b["h"] * s
        cx, cy = {"tl": (x + 6, y + 6), "tr": (x + w - 30, y + 30), "b": (x + w / 2, y + h + 36)}[where]
        d.ellipse((cx - r - 4, cy - r - 4, cx + r + 4, cy + r + 4), fill="#ffffff")
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill="#e8590c")
        d.text((cx, cy + 1), ch, font=f, fill="#ffffff", anchor="mm")
    save(img, name, width)


# 설치 화면(그대로)
for src, name in [("B-setup-1-welcome", "setup-b-1"), ("B-setup-3-components", "setup-b-3"), ("B-setup-5-finish", "setup-b-5"),
                  ("A-setup-3-components", "setup-a-3")]:
    save(Image.open(shots / f"{src}.png"), name, lossless=True)

# 바탕 화면 아이콘 두 개를 나란히(시험 PC 화면에서 잘라 2배로)
a = Image.open(shots / "A-desktop-1.png").crop((0, 0, 118, 76))
b = Image.open(shots / "B-desktop-1.png").crop((0, 0, 118, 76))
bg = Image.open(shots / "B-desktop-1.png").convert("RGB").getpixel((640, 400))  # 바탕 화면 색
pair = Image.new("RGB", (118 * 2 + 40, 76), bg)
pair.paste(b, (0, 0))
pair.paste(a, (118 + 40, 0))
save(pair.resize((pair.width * 2, pair.height * 2), Image.LANCZOS), "desktop-icons", lossless=True)

# 화면 설명(번호 표시)
callouts(figs / "a-top.png", figs / "a-top.json",
         [("가", "flow", "tl"), ("나", "key", "tl"), ("다", "car", "tl"), ("라", "manual", "tr"),
          ("마", "tf", "tl"), ("바", "log", "tl"), ("사", "safe", "tl"), ("아", "guide", "b")], "screen-a")
callouts(figs / "b-top.png", figs / "b-top.json",
         [("가", "flow", "tl"), ("나", "esys", "tl"), ("다", "key", "tl"), ("라", "tf", "tl"),
          ("마", "log", "tl"), ("바", "safe", "tl"), ("사", "guide", "b")], "screen-b")

# 상태 줄(1·2·3단계)
for n in ["a-flow-connected", "b-flow-connected", "b-flow-busy", "a-flow-slow", "a-flow-boff", "a-flow-refused", "a-flow-practice"]:
    save(Image.open(figs / f"{n}.png"), n.replace("-flow", ""), 1400)

# 카드
for n, w in [("b-key", 1000), ("a-key-paste", 1000), ("b-esys", 1000), ("a-car", 1000),
             ("a-car-practice", 1000), ("b-checkcar-practice", 1000)]:
    save(Image.open(figs / f"{n}.png"), n, w)

# 이 PC 설정 두 줄(자동 실행·바탕 화면 아이콘)을 위아래로
rows = [Image.open(figs / f"{n}.png").convert("RGB") for n in ("b-auto-row", "b-icon-row")]
st = Image.new("RGB", (max(r.width for r in rows), sum(r.height for r in rows) + 8), "#ffffff")
yy = 0
for r in rows:
    st.paste(r, (0, yy))
    yy += r.height + 8
save(st, "pc-rows", 1000)
