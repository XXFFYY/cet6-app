#!/usr/bin/env python3
"""Check vector purity, reference silhouette, raster sizes and published resources."""
import hashlib
import io
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

import cairosvg
from PIL import Image

APP = Path(__file__).resolve().parents[1]
PUBLIC = APP / 'public'
svg_bytes = (PUBLIC / 'cet6-icon.svg').read_bytes()
svg = ET.fromstring(svg_bytes)
assert svg.attrib['viewBox'] == '0 0 180 180'
assert all(node.tag.rsplit('}', 1)[-1] in {'svg', 'g', 'rect', 'path'} for node in svg.iter())
assert all('href' not in name for node in svg.iter() for name in node.attrib)
assert b'url(' not in svg_bytes and b'base64' not in svg_bytes

# Ignore paper grain, comparing the original brown drawing at native resolution.
reference = Image.open(APP / 'verification/icon-reference.png').convert('RGB')
rendered = Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg_bytes, output_width=180, output_height=180))).convert('RGB')
def silhouette(image):
    return {index for index, (r, g, b) in enumerate(image.get_flattened_data() if hasattr(image, 'get_flattened_data') else image.getdata())
            if index // 180 < 141 and r < 150 and g < 128 and b < 108}
original_mask, vector_mask = silhouette(reference), silhouette(rendered)
iou = len(original_mask & vector_mask) / len(original_mask | vector_mask)
assert iou > .94, f'Reference drawing differs: silhouette IoU {iou:.4f}'

sizes = {'apple-touch-icon.png': 180, 'cet6-icon-192.png': 192, 'cet6-icon-512.png': 512}
for name, size in sizes.items():
    image = Image.open(PUBLIC / name)
    assert image.size == (size, size), (name, image.size)
    assert image.mode == 'RGB', 'App icons must have an opaque background'
    assert image.getpixel((0, 0)) == (246, 241, 228)

assets = ['cet6-icon.svg', *sizes]
responses = []
for name in [*assets, 'cet6-app.html', 'cet6-master-workspace.html', 'cet6-master-demo.html']:
    expected = (APP / 'dist' / (name if name in assets else 'index.html')).read_bytes()
    with urllib.request.urlopen('http://127.0.0.1:8080/files/' + name, timeout=20) as response:
        payload = response.read()
        assert response.status == 200
        assert payload == expected, f'Published file differs: {name}'
        if name == 'cet6-icon.svg':
            assert 'svg' in response.headers['Content-Type']
        elif name.endswith('.png'):
            assert 'image/png' in response.headers['Content-Type']
        else:
            text = payload.decode()
            for icon in ['cet6-icon.svg', 'apple-touch-icon.png', 'cet6-icon-192.png']:
                assert re.search(r'href="\./' + re.escape(icon) + r'\?v=[a-f0-9]+"', text), icon
        responses.append({'name': name, 'status': response.status, 'bytes': len(payload), 'sha256': hashlib.sha256(payload).hexdigest()})
report = {'passed': True, 'svg_bytes': len(svg_bytes), 'reference_silhouette_iou': round(iou, 5),
          'raster_sizes': sizes, 'published': responses}
(APP / 'verification/icon-assets.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False, indent=2))
