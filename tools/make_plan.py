#!/usr/bin/env python3
"""Turn a floor plan drawing into a plan folder for the planner.

Writes plans/<id>/plan.png and plans/<id>/plan.js and lists the id in
plans/index.js. See README.md for a walkthrough.

The wall detection assumes a drawing with walls filled in one solid colour on
a white page, with windows drawn as white gaps in the outer wall. Use
--no-mask for drawings that do not look like that.
"""
import argparse
import base64
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
EIGHT = ndi.generate_binary_structure(2, 2)


def hex_color(value):
    value = value.lstrip('#')
    if not re.fullmatch(r'[0-9a-fA-F]{6}', value):
        raise argparse.ArgumentTypeError(f'not a hex colour: {value}')
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def anchor(value):
    try:
        x, y, direction = value.split(',')
        if direction not in ('h', 'v'):
            raise ValueError
        return int(x), int(y), direction
    except ValueError:
        raise argparse.ArgumentTypeError(f'expected X,Y,h or X,Y,v: {value}')


def box(value):
    try:
        x, y, w, h = (int(v) for v in value.split(','))
        return x, y, x + w, y + h
    except ValueError:
        raise argparse.ArgumentTypeError(f'expected X,Y,W,H: {value}')


def polygon(value):
    try:
        points = [tuple(int(v) for v in point.split(',')) for point in value.split(';')]
        if len(points) < 3 or any(len(point) != 2 for point in points):
            raise ValueError
        return points
    except ValueError:
        raise argparse.ArgumentTypeError(f'expected X,Y;X,Y;X,Y: {value}')


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source', type=Path, help='PDF or image of the floor plan')
    p.add_argument('--id', required=True, help='folder name under plans/, e.g. storgatan-12')
    p.add_argument('--name', help='name shown in the planner (default: the id)')
    p.add_argument('--url', help='link to the listing, shown next to the plan menu')
    scale = p.add_mutually_exclusive_group()
    scale.add_argument('--area', type=float, help='stated living area in m²; the scale is derived from it')
    scale.add_argument('--px-per-m', type=float, help='known scale of the final image in pixels per metre')
    p.add_argument('--north', type=float, help='direction of north on the final image, degrees clockwise from up')
    p.add_argument('--page', type=int, default=1, help='PDF page (default 1)')
    p.add_argument('--dpi', type=int, default=600, help='PDF render resolution (default 600)')
    p.add_argument('--rotate', type=float, default=0, help='rotate counter-clockwise by this many degrees so the walls are axis-aligned')
    p.add_argument('--crop', type=box, metavar='X,Y,W,H', help='crop, in pixels, applied after rotating')
    p.add_argument('--wall-color', type=hex_color, default='05469a', help='fill colour of the walls (default 05469a)')
    p.add_argument('--floor-region', type=polygon, action='append', metavar='POINTS',
                   help='manually outline usable floor as X,Y;X,Y;X,Y;... in final-image pixels. Repeatable; '
                        'walls are still blocked inside these regions.')
    p.add_argument('--outline-walls', type=int, metavar='LENGTH',
                   help='walls are drawn as two dark lines with white between; LENGTH is the shortest wall line in '
                        'pixels, so shorter strokes such as text and door arcs are ignored')
    p.add_argument('--tolerance', type=int, default=60, help='per-channel tolerance for the wall colour (default 60)')
    p.add_argument('--exclude-color', type=hex_color, action='append', default=[],
                   help='fill colour of areas that are not living area, e.g. a balcony; only used with --area. Repeatable')
    p.add_argument('--wall-px', type=int, help='walls thicker than about twice this are outer walls (default 0.5%% of the image width)')
    p.add_argument('--cell', type=int, help='wall mask cell size in pixels (default: about 885 cells across)')
    p.add_argument('--dim', type=anchor, action='append', default=[], metavar='X,Y,h|v',
                   help='add a wall-to-wall measurement through this point, horizontal or vertical. Repeatable')
    p.add_argument('--no-mask', action='store_true', help='skip wall detection; needs --px-per-m or calibration in the planner')
    args = p.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', args.id):
        p.error('--id may only contain a-z, 0-9 and dashes')
    if args.no_mask and (args.area or args.dim):
        p.error('--area and --dim need wall detection; drop --no-mask')
    if args.no_mask and args.floor_region:
        p.error('--floor-region needs a wall mask; drop --no-mask')
    return args


def load(args):
    if args.source.suffix.lower() == '.pdf':
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'page.png'
            subprocess.run(
                ['gs', '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=png16m', f'-r{args.dpi}',
                 '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4',
                 f'-dFirstPage={args.page}', f'-dLastPage={args.page}', f'-sOutputFile={out}', str(args.source)],
                check=True)
            img = Image.open(out).convert('RGB')
            img.load()
    else:
        img = Image.open(args.source).convert('RGBA')
        # Transparent backgrounds, common in WebP and PNG exports, become white page.
        img = Image.alpha_composite(Image.new('RGBA', img.size, 'white'), img).convert('RGB')
    if args.rotate:
        img = img.rotate(args.rotate, resample=Image.BICUBIC, expand=True, fillcolor='white')
    if args.crop:
        img = img.crop(args.crop)
    return img


def near(rgb, color, tolerance):
    return np.all(np.abs(rgb - np.array(color)) <= tolerance, axis=-1)


def detect(img, args):
    """Returns (blocked, floor): where furniture cannot go, and the living area."""
    rgb = np.asarray(img).astype(int)
    wall_px = args.wall_px or max(2, round(img.width * 0.005))

    if args.floor_region:
        regions = Image.new('1', img.size, 0)
        from PIL import ImageDraw
        draw = ImageDraw.Draw(regions)
        for points in args.floor_region:
            draw.polygon(points, fill=1)
        floor = np.asarray(regions, dtype=bool).copy()
        wall = near(rgb, args.wall_color, args.tolerance)
        if not wall.any():
            sys.exit('Found no walls. Check --wall-color and --tolerance.')
        floor &= ~wall
        return ~floor, floor

    white = np.all(rgb > 250, axis=-1)
    labels, _ = ndi.label(white)
    edge = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    outside = np.isin(labels, edge[edge > 0])
    labels, count = ndi.label(~outside)
    if not count:
        sys.exit('Found nothing but white page. Is the background white?')
    sizes = ndi.sum(~outside, labels, range(1, count + 1))
    inside = ndi.binary_fill_holes(labels == 1 + np.argmax(sizes))

    if args.outline_walls:
        # Keep long straight dark strokes, then fill the white between the two lines of each wall.
        dark = inside & (rgb.mean(axis=-1) < 160)
        n = args.outline_walls
        strokes = ndi.binary_opening(dark, structure=np.ones((1, n))) | ndi.binary_opening(dark, structure=np.ones((n, 1)))
        gap = 2 * wall_px + 6
        wall = inside & ndi.binary_closing(strokes, structure=np.ones((gap, gap)), border_value=0)
    else:
        wall = inside & near(rgb, args.wall_color, args.tolerance)
    if not wall.any():
        sys.exit('Found no walls. Check --wall-color and --tolerance, or use --no-mask.')
    outer = ndi.binary_opening(wall, structure=EIGHT, iterations=wall_px)
    outer = ndi.binary_dilation(outer, structure=EIGHT, iterations=max(1, wall_px // 4)) & wall

    labels, _ = ndi.label(inside & white)
    rim = ndi.binary_dilation(~inside, structure=EIGHT, iterations=wall_px + 2)
    hit = np.unique(labels[rim & (labels > 0)])
    window = np.isin(labels, hit) & (labels > 0)
    if args.outline_walls:
        # Outlined walls already enclose their windows, and every room touches the white inside its outer wall.
        window[:] = False

    excluded = np.zeros_like(inside)
    for color in args.exclude_color:
        excluded |= near(rgb, color, 12)
    # Living area is measured inside the outer walls and includes inner walls.
    floor = inside & ~outer & ~window & ~excluded
    return wall | window | ~inside, floor


def measure(blocked, x, y, direction):
    h, w = blocked.shape
    if not (0 <= x < w and 0 <= y < h) or blocked[y, x]:
        sys.exit(f'--dim {x},{y},{direction} is not on open floor')
    line = blocked[y] if direction == 'h' else blocked[:, x]
    start = end = x if direction == 'h' else y
    while start > 0 and not line[start - 1]:
        start -= 1
    while end < len(line) - 1 and not line[end + 1]:
        end += 1
    return [start, y, end + 1, y] if direction == 'h' else [x, start, x, end + 1]


def pack(blocked, cell):
    h, w = blocked.shape[0] // cell, blocked.shape[1] // cell
    cells = blocked[:h * cell, :w * cell].reshape(h, cell, w, cell).mean(axis=(1, 3)) > 0.5
    data = base64.b64encode(np.packbits(cells.flatten()).tobytes()).decode()
    return {'cell': cell, 'w': w, 'h': h, 'data': data}


def register(plan_id):
    index = ROOT / 'plans' / 'index.js'
    text = index.read_text()
    if re.search(rf"'{re.escape(plan_id)}'", text):
        return
    updated = re.sub(r'\n\];', f"\n  '{plan_id}',\n];", text, count=1)
    if updated == text:
        sys.exit(f"Could not add the plan to {index}; add '{plan_id}' to the list by hand.")
    index.write_text(updated)


def main():
    args = parse_args()
    img = load(args)
    plan = {'name': args.name or args.id, 'image': 'plan.png', 'width': img.width, 'height': img.height}
    if args.url:
        plan['url'] = args.url
    px_per_m = args.px_per_m

    if not args.no_mask:
        blocked, floor = detect(img, args)
        if args.area:
            px_per_m = round(float((floor.sum() / args.area) ** 0.5), 1)
        if args.dim:
            plan['dims'] = [measure(blocked, *a) for a in args.dim]
        mask = pack(blocked, args.cell or max(1, round(img.width / 885)))
    if px_per_m:
        plan['pxPerM'] = px_per_m
    if args.north is not None:
        plan['north'] = args.north

    folder = ROOT / 'plans' / args.id
    folder.mkdir(parents=True, exist_ok=True)
    img.save(folder / 'plan.png', optimize=True)
    lines = [f'  {key}: {json.dumps(value, ensure_ascii=False)},' for key, value in plan.items()]
    if not args.no_mask:
        # One bit per cell x cell pixels, row by row; set = wall, window or outside.
        lines.append(f'  mask: {json.dumps(mask)},')
    (folder / 'plan.js').write_text(
        '// Generated by tools/make_plan.py. name, url, north and pxPerM are safe to edit by hand.\n'
        f"(window.MOBLERA_PLANS ||= {{}})['{args.id}'] = {{\n" + '\n'.join(lines) + '\n};\n')
    register(args.id)

    print(f'Wrote {folder.relative_to(ROOT)}/ ({img.width}x{img.height} px)')
    if px_per_m:
        print(f'Scale: {px_per_m} px/m, so the image covers {img.width / px_per_m:.1f} x {img.height / px_per_m:.1f} m')
    else:
        print('No scale set. In the planner, measure a known distance and use "Ange verklig längd…".')


if __name__ == '__main__':
    main()
