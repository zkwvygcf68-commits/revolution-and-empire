"""Verify distributed historic artwork or rebuild its WebP variants from verified sources."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from PIL import Image, ImageOps


ROOT = Path(__file__).resolve().parents[2] / 'assets' / 'art'
SIZES = {'image': (780, 80), 'thumbnail': (180, 74)}
LICENSES = {'Public domain', 'CC0', 'CC BY 2.5'}
SOURCES = {'thumb.wikimedia.org', 'upload.wikimedia.org'}


def verify(item, expected_files):
    assert re.fullmatch(r'[a-z0-9-]+', item['id']), item['id']
    assert item['licenseLabel'] in LICENSES, item['id']
    assert item['originalRights'] == 'Public domain', item['id']
    assert urlparse(item['source']).hostname == 'commons.wikimedia.org', item['id']
    assert urlparse(item['download']).hostname in SOURCES, item['id']
    assert all(item[key] for key in ('artist', 'date', 'title', 'alt', 'accessed', 'licenseUrl', 'sourceSha256')), item['id']
    if item['licenseLabel'] == 'CC BY 2.5':
        assert item['attribution'] and item['alterations'], item['id']
    for variant, (size, _) in SIZES.items():
        info = item[variant]
        path = info['path']
        assert path == item['id'] + ('-thumb' if variant == 'thumbnail' else '') + '.webp', path
        expected_files.add(path)
        raw = (ROOT / path).read_bytes()
        assert len(raw) == info['bytes'] and hashlib.sha256(raw).hexdigest() == info['sha256'], path
        with Image.open(io.BytesIO(raw)) as artwork:
            assert artwork.format == 'WEBP' and artwork.size == (info['width'], info['height']), path
            assert max(artwork.size) <= size and len(raw) <= (18000 if variant == 'thumbnail' else 145000), path


def rebuild(item):
    request = Request(item['download'], headers={'User-Agent': 'RevolutionAndEmpire/1.0 (historic artwork verification)'})
    with urlopen(request, timeout=30) as response:
        assert urlparse(response.url).hostname in SOURCES
        raw = response.read(12_000_000)
    assert hashlib.sha256(raw).hexdigest() == item['sourceSha256'], item['id']
    with Image.open(io.BytesIO(raw)) as artwork:
        image = ImageOps.exif_transpose(artwork).convert('RGB')
        for variant, (size, quality) in SIZES.items():
            output = image.copy()
            output.thumbnail((size, size), Image.Resampling.LANCZOS)
            output.save(ROOT / item[variant]['path'], 'WEBP', quality=quality, method=6)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rebuild', metavar='ID', help='Download and rebuild a verified manifest entry')
    args = parser.parse_args()
    items = json.loads((ROOT / 'manifest.json').read_text())['items']
    by_id = {item['id']: item for item in items}
    assert len(by_id) == len(items)
    if args.rebuild:
        rebuild(by_id[args.rebuild])
    files = set()
    for item in items:
        verify(item, files)
    assert files == {path.name for path in ROOT.glob('*.webp')}, 'Unregistered artwork'
    total = sum((ROOT / name).stat().st_size for name in files)
    print(f'{len(items)} historic artworks, {len(files)} WebP files, {total:,} bytes')


if __name__ == '__main__':
    main()
