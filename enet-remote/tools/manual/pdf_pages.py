#!/usr/bin/env python3
"""PDF의 이름 붙은 위치(목차 링크가 가리키는 장 id)가 몇 쪽인지 JSON으로 냅니다. make_pdf.js 가 씁니다."""
import json
import sys

from pypdf import PdfReader

r = PdfReader(sys.argv[1])
out = {}
for name, dest in r.named_destinations.items():
    try:
        out[str(name).lstrip("/")] = r.get_destination_page_number(dest) + 1
    except Exception:
        pass
print(json.dumps({"pages": len(r.pages), "dest": out}, ensure_ascii=False))
