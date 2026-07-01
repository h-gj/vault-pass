#!/usr/bin/env python3
"""Generate simple PNG icons for the VaultPass extension."""

import struct
import zlib

def create_png(size, filename):
    """Create a minimal purple gradient lock icon PNG."""
    pixels = []
    cx, cy = size / 2, size / 2
    r = size * 0.35

    for y in range(size):
        row = []
        for x in range(size):
            dx, dy = x - cx, y - cy
            dist = (dx * dx + dy * dy) ** 0.5

            # Purple gradient background circle
            if dist <= r:
                t = (x + y) / (2 * size)
                red = int(102 + t * (118 - 102))
                green = int(126 + t * (75 - 126))
                blue = int(234 + t * (162 - 234))
                row.extend([red, green, blue, 255])
            else:
                row.extend([0, 0, 0, 0])
        pixels.append(bytes([0] + row))

    raw = b''.join(pixels)
    compressed = zlib.compress(raw)

    def chunk(chunk_type, data):
        c = chunk_type + data
        crc = zlib.crc32(c) & 0xffffffff
        return struct.pack('>I', len(data)) + c + struct.pack('>I', crc)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', ihdr)
    png += chunk(b'IDAT', compressed)
    png += chunk(b'IEND', b'')

    with open(filename, 'wb') as f:
        f.write(png)
    print(f'Created {filename}')

if __name__ == '__main__':
    import os
    script_dir = os.path.dirname(os.path.abspath(__file__))
    icons_dir = os.path.join(script_dir, '..', 'icons')
    os.makedirs(icons_dir, exist_ok=True)
    for s in [16, 48, 128]:
        create_png(s, os.path.join(icons_dir, f'icon{s}.png'))
