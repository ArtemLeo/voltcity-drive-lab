import * as T from 'three';

// Small tileable maps generated once. Separate seed keeps the city layout stable.
export function streetSurfaces() {
  let seed = 731;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function tile(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    draw(canvas.getContext('2d')!);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.anisotropy = 4;
    return map;
  }
  const asphalt = tile(512, 512, (c) => {
    const pixels = c.createImageData(512, 512);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const level = 210 + 38 * (random() + random() - 1);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = level;
      pixels.data[i + 3] = 255;
    }
    c.putImageData(pixels, 0, 0);
    for (let i = 0; i < 160; i++) {
      const x = random() * 512,
        y = random() * 512,
        r = 6 + random() * 64;
      for (const dx of [-512, 0, 512])
        for (const dy of [-512, 0, 512]) {
          if (x + dx + r < 0 || x + dx - r > 512 || y + dy + r < 0 || y + dy - r > 512) continue;
          const wash = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          wash.addColorStop(0, i % 2 ? '#00000007' : '#ffffff0c');
          wash.addColorStop(1, 'transparent');
          c.fillStyle = wash;
          c.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
        }
    }
  });
  const paving = tile(256, 256, (c) => {
    c.fillStyle = '#8c9398';
    c.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 8; y++)
      for (let x = -1; x < 4; x++) {
        const left = x * 64 + (y % 2) * 32;
        const v = 213 + Math.floor(random() * 20);
        c.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
        c.fillRect(left, y * 32, 63, 31);
        c.fillStyle = '#ffffff70';
        c.fillRect(left, y * 32, 63, 1);
      }
  });
  const windows = tile(512, 128, (c) => {
    c.fillStyle = '#273645';
    c.fillRect(0, 0, 512, 128);
    for (let i = 0; i < 8; i++) {
      const x = i * 64;
      const glass = c.createLinearGradient(x, 0, x + 25, 128);
      glass.addColorStop(0, '#527491');
      glass.addColorStop(0.16, '#88acc1');
      glass.addColorStop(1, '#203d50');
      c.fillStyle = glass;
      c.fillRect(x + 2, 5, 60, 118);
      c.fillStyle = '#acc0cb42';
      c.fillRect(x + 2, 5, 60, random() * 55);
      // Slatted blinds, recessed frames and a thin sky glint.
      c.fillStyle = '#16273a66';
      for (let y = 9; y < 14 + ((i * 23) % 52); y += 5) c.fillRect(x + 2, y, 60, 2);
      c.fillStyle = '#e0f4ff85';
      c.fillRect(x + 3, 6, 2, 110);
      c.fillRect(x + 3, 6, 58, 2);
      c.fillStyle = '#192534';
      c.fillRect(x, 93, 64, 3);
      c.fillStyle = '#b3c3cb';
      c.fillRect(x, 124, 64, 4);
    }
  });
  const surfaces = new Map([
    [0x343945, { map: asphalt, tint: 0x484d59, size: 6 }],
    [0x818183, { map: paving, tint: 0x969696, size: 4 }],
    [0x314758, { map: windows, tint: 0xc6dce6, size: 0 }],
    [0x232f42, { map: windows, tint: 0xb2bec9, size: 0 }],
  ]);
  return {
    material(color: number, geometry: T.BufferGeometry) {
      const surface = surfaces.get(color);
      if (!surface) return new T.MeshLambertMaterial({ color });
      const { map, tint, size } = surface;
      const pos = geometry.getAttribute('position'),
        uv = geometry.getAttribute('uv');
      for (let i = 0; i < pos.count; i++) {
        if (size) uv.setXY(i, pos.getX(i) / size, pos.getZ(i) / size);
        else uv.setXY(i, uv.getX(i) * (color === 0x314758 ? 0.5 : 2), uv.getY(i));
      }
      return new T.MeshLambertMaterial({ color: tint, map });
    },
    dispose() {
      for (const { map } of surfaces.values()) map.dispose();
    },
  };
}
