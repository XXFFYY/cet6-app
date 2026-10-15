#!/usr/bin/env python3
"""Render the canonical vector icon and keep the first-paint splash identical.

Install scripts/icon-requirements.txt in a virtual environment before running.
"""
import hashlib
import io
import re
from pathlib import Path
import xml.etree.ElementTree as ET

import cairosvg
from PIL import Image

APP = Path(__file__).resolve().parents[1]
SIZES = {'apple-touch-icon.png': 180, 'cet6-icon-192.png': 192, 'cet6-icon-512.png': 512}


def main():
    svg = (APP / 'public/cet6-icon.svg').read_text()
    root = ET.fromstring(svg)
    assert root.attrib['viewBox'] == '0 0 180 180'
    assert all(node.tag.rsplit('}', 1)[-1] in {'svg', 'g', 'rect', 'path'} for node in root.iter())
    assert not any('href' in name for node in root.iter() for name in node.attrib)
    for filename, size in SIZES.items():
        raster = cairosvg.svg2png(bytestring=svg.encode(), output_width=size * 4, output_height=size * 4)
        image = Image.open(io.BytesIO(raster)).convert('RGB')
        image = image.resize((size, size), Image.Resampling.LANCZOS)
        image.save(APP / 'public' / filename, optimize=True)
        print(f'{filename}: {size}×{size}')

    # Embed the exact paths: opening the splash requires no image/font request.
    inline = svg.replace('width="180" height="180" role=', 'width="88" height="88" class="splash-logo-img" role=', 1).strip()
    index_path = APP / 'index.html'
    html = index_path.read_text()
    html, count = re.subn(r'<svg\b[^>]*class="splash-logo-img"[\s\S]*?</svg>', lambda _: inline, html, count=1)
    assert count == 1, 'Expected exactly one inline splash SVG'
    version = hashlib.sha256(svg.encode()).hexdigest()[:12]
    html = re.sub(r'(href="\./(?:cet6-icon\.svg|apple-touch-icon\.png|cet6-icon-192\.png))(?:\?v=[^"]*)?"',
                  lambda match: match[1] + '?v=' + version + '"', html)
    index_path.write_text(html)
    print(f'Splash and icon URLs synchronized: {version}')


if __name__ == '__main__':
    main()
