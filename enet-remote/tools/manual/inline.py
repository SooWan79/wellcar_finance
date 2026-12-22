#!/usr/bin/env python3
"""docs/guide.html 안의 그림(<img data-img="이름">)을 docs/img/이름.webp 로 바꿔 넣습니다.

안내서는 프로그램(/guide)·설치 폴더·아티팩트에서 파일 하나로 열려야 하므로 그림을 data: 주소로 품습니다.
그림을 바꿨으면 이 스크립트를 다시 돌리세요(docs 패키지 시험이 어긋남을 잡습니다).

  python3 tools/manual/inline.py
"""
import base64
import re
from pathlib import Path

root = Path(__file__).resolve().parents[2] / "docs"
html = (root / "guide.html").read_text(encoding="utf-8")
used = set()


def fill(m):
    tag = m.group(0)
    name = re.search(r'\bdata-img="([^"]+)"', tag).group(1)
    data = (root / "img" / f"{name}.webp").read_bytes()
    used.add(name)
    uri = "data:image/webp;base64," + base64.b64encode(data).decode()
    return re.sub(r'\bsrc="[^"]*"', f'src="{uri}"', tag, count=1)


html = re.sub(r'<img\b[^>]*\bdata-img="[^"]+"[^>]*>', fill, html)
(root / "guide.html").write_text(html, encoding="utf-8")
unused = sorted(p.stem for p in (root / "img").glob("*.webp") if p.stem not in used)
print(f"그림 {len(used)}개를 넣었습니다. guide.html {len(html.encode()) // 1024}KB" + (f" (안 쓰는 그림: {', '.join(unused)})" if unused else ""))
