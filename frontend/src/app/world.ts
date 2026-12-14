import { streetSurfaces } from './surfaces';
import { parks, shore } from './island';
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type LightPlan = { colors: ('green' | 'amber' | 'red')[]; offsets: Record<string, number> };

export type ParkingStatus = { gear: 'D' | 'R'; speed: number; progress: number };

// Local +Z points backwards. Ease to rest before every change of gear.
const strokes = [
  [1.6, 0, -1.4],
  [11.5, -1.4, 17],
  [2.1, 17, 14.8],
  [1.4, 14.8, 15.5],
] as const;
const duration = strokes.reduce((sum, [seconds]) => sum + seconds, 0);
function parkingPose(time: number) {
  let start = 0;
  for (const [seconds, from, to] of strokes) {
    const end = start + seconds;
    if (time < end) {
      const t = (time - start) / seconds;
      const z = T.MathUtils.lerp(from, to, t * t * (3 - 2 * t));
      // Track the tangent of the S curve as the rear crosses into the curb lane.
      const u = T.MathUtils.clamp((z - 5) / 10, 0, 1);
      const slope = (2.9 * 6 * u * (1 - u)) / 10;
      const speed = ((Math.abs(to - from) * 6 * t * (1 - t)) / seconds) * Math.hypot(1, slope);
      const status: ParkingStatus = {
        gear: to > from ? 'R' : 'D',
        speed: speed * 3.6,
        progress: time / duration,
      };
      return { z, x: 3.25 + 2.9 * u * u * (3 - 2 * u), turn: Math.atan(slope), status };
    }
    start = end;
  }
  return { z: 15.5, x: 6.15, turn: 0, status: null };
}

export function world(
  canvas: HTMLCanvasElement,
  read: () => {
    x: number;
    y: number;
    heading_deg: number;
    state: string;
    last_sequence: number;
    last_seen: string | null;
    destination_id: string;
    route: string[];
    route_index: number;
    remaining: number;
  } | null,
  lightPlan: () => LightPlan | undefined,
  node: (id: string) => { x: number; y: number },
  report: (point: { x: number; y: number; heading_deg: number; remaining: number }) => void,
  onParking: (status: ParkingStatus | null) => void,
  cameraMode: () => number,
  aerial: (url: string) => void,
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(47, 1, 0.1, 420);
  scene.fog = new T.FogExp2(0x9fb5c3, 0.0036);
  const pm = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment(),
    env = pm.fromScene(room);
  scene.environment = env.texture;
  room.dispose();
  pm.dispose();
  const sky = new T.Mesh(
    new T.SphereGeometry(350, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      vertexShader:
        'varying vec3 v; void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 v;
      float ridge(float a){
        return .057+.031*sin(7.*a)+.023*cos(13.*a)+.013*sin(27.*a)+.005*cos(63.*a)+.002*sin(157.*a);
      }
      void main(){
        vec3 d=normalize(v);
        float a=atan(d.x,d.z);
        vec3 c=mix(vec3(.48,.61,.69),vec3(.075,.22,.4),smoothstep(0.,.55,d.y));
        float h=ridge(a);
        if(d.y<h)c=mix(vec3(.23,.33,.41),vec3(.55,.62,.64),smoothstep(.065,.115,d.y+.005*sin(a*180.)));
        if(d.y<ridge(a+1.3)*.52)c=vec3(.115,.218,.265)+.04*sin(43.*a);
        if(d.y<.001)c=vec3(.04,.16,.225);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  );
  scene.add(sky, new T.HemisphereLight(0xfffaff, 0x7786ad, 1.6));
  const sun = new T.DirectionalLight(0xffecd4, 1.68);
  sun.position.set(40, 35, -50);
  scene.add(sun);
  const city = new Map<number, T.BufferGeometry[]>(),
    cube = new T.BoxGeometry(),
    leaf = new T.IcosahedronGeometry(1, 0),
    trunk = new T.CylinderGeometry(0.55, 1, 1, 8);
  function block(
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    g: T.BufferGeometry = cube,
  ) {
    const shape = g.clone().scale(w, h, d).translate(x, y, z);
    if (!city.has(c)) city.set(c, []);
    city.get(c)!.push(shape);
  }
  let seed = 23;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Layered shallows, sand and a green coastal strip under the street grid.
  block(0x0a415f, 500, -1.1, 400, 2400, 0.2, 2000);
  const land = new T.Shape(shore.map(([x, z]) => new T.Vector2(x, -z)));
  const coast = new T.ShapeGeometry(land).rotateX(-Math.PI / 2);
  for (const [scale, y, color] of [
    [1.055, -0.86, 0x116382],
    [1.035, -0.68, 0x238e99],
    [1.016, -0.49, 0x79c8bb],
    [1, -0.3, 0xe3c798],
    [0.977, -0.11, 0x547956],
  ]) {
    const layer = new T.Mesh(coast, new T.MeshLambertMaterial({ color }));
    layer.scale.set(scale, 1, scale);
    layer.position.set(500 * (1 - scale), y, 400 * (1 - scale));
    scene.add(layer);
  }
  for (let n = 0; n <= 6; n++) {
    block(0x343945, 500, -0.061, 90 + n * 100, 814, 0.1, 16);
    block(0x343945, 110 + n * 130, -0.06, 390, 16, 0.1, 634);
    if (n < 6) {
      block(0xadaea9, 175 + n * 130, 0.01, 683.4, 114, 0.01, 0.12);
      block(0xadaea9, 175 + n * 130, 0.01, 696.6, 114, 0.01, 0.12);
      for (const k of [-1, 1]) block(0xadaea9, 890 + k * 6.6, 0.01, 140 + n * 100, 0.12, 0.01, 84);
      for (let m = 10; m < 122; m += 6) {
        block(0xb7a683, 110 + n * 130 + m, 0.01, 690, 3, 0.01, 0.14);
        if (m < 92) block(0xb7a683, 890, 0.01, 90 + n * 100 + m, 0.14, 0.01, 3);
      }
    }
  }
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 6; j++) {
      const x = 110 + i * 130,
        z = 90 + j * 100;
      block(0x99999a, x + 65, 0.08, z + 50, 114, 0.16, 84);
      block(0x818183, x + 65, 0.17, z + 50, 113, 0.05, 83);
      for (let n = 10; n < 122; n += 6) {
        block(0xb7a683, x + n, 0.01, z, 3, 0.01, 0.14);
        if (n < 92) block(0xb7a683, x, 0.01, z + n, 0.14, 0.01, 3);
      }
      for (const k of [-1, 1]) {
        block(0xadaea9, x + k * 6.6, 0.01, z + 50, 0.12, 0.01, 84);
        block(0xadaea9, x + 65, 0.01, z + k * 6.6, 114, 0.01, 0.12);
        for (let n = -6; n <= 6; n += 1.3) {
          block(0x959693, x + n, 0.015, z + k * 9, 0.65, 0.01, 3);
          block(0x959693, x + k * 9, 0.015, z + n, 3, 0.01, 0.65);
        }
      }
      // Powder-coated street lights and flush storm drains along the kerb.
      for (const t of [40, 90]) {
        const px = x + t,
          pz = z + 90.7;
        block(0x435160, px, 3.6, pz, 0.14, 7.2, 0.14, trunk);
        block(0x34414b, px, 0.56, pz, 0.26, 0.86, 0.26, trunk);
        block(0x435160, px, 7.15, pz + 1.05, 0.105, 0.105, 2.2);
        block(0x333e48, px, 7.12, pz + 2.35, 0.48, 0.14, 1.12);
        block(0xdde4e1, px, 7.038, pz + 2.35, 0.4, 0.035, 0.92);
        block(0x21262c, px, 0.009, z + 92.55, 0.88, 0.015, 0.52);
        for (let k = -3; k <= 3; k++)
          block(0x59626b, px + k * 0.11, 0.02, z + 92.55, 0.045, 0.015, 0.5);
      }
      if (i === 1 && j === 4) continue; // Railway station forecourt
      const green = parks.some((p) => p.x === x && p.y === z);
      if (green) {
        block(0x547956, x + 65, 0.2, z + 50, 107, 0.04, 77);
        block(0xb5a487, x + 65, 0.23, z + 50, 107, 0.01, 3);
      }
      const landmark = j === 0 && (i === 1 || i === 2);
      for (let a = 0; !green && !landmark && a < 4; a++)
        for (let b = 0; b < 3; b++) {
          const X = x + 26 + a * 26,
            Z = z + 25 + b * 25,
            H = 7 + Math.floor(rand() ** 2 * 13) * 3;
          block(
            [0x41536a, 0x596679, 0x917d73, 0x475361][Math.floor(rand() * 4)],
            X,
            H / 2,
            Z,
            24,
            H,
            23,
          );
          block(0x394457, X, H, Z, 16, 2, 14);
          for (let y = 3; y < H; y += 3) {
            block(0x232f42, X, y, Z, 24.1, 1.8, 23.1);
            if (rand() < 0.34) block(0xffce87, X, y, Z, 24.2, 1.1, 5);
          }
          for (let p = -10; p <= 10; p += 5) block(0xa99e90, X + p, H / 2, Z, 0.35, H, 23.3);
        }
      // Cluster crowns around irregular branch tips, leaving gaps along the sidewalk.
      for (let n = 0; n < (green ? 30 : 6); n++) {
        if (rand() < 0.22) continue;
        const X =
          n >= 6 ? x + 17 + rand() * 96 : n < 3 ? x + 10 : x + 22 + (n - 3) * 39 + rand() * 8;
        const Z =
          n >= 6
            ? z + (n % 2 ? 17 : 55) + rand() * 28
            : n < 3
              ? z + 19 + n * 26 + rand() * 8
              : z + 10;
        const size = 0.72 + rand() * 0.53;
        block(0x514237, X, 2 * size, Z, 0.21 * size, 4 * size, 0.21 * size, trunk);
        const palette =
          rand() < 0.5
            ? [0x294634, 0x385938, 0x587641, 0x799251]
            : [0x233f38, 0x33564a, 0x486d50, 0x658558];
        for (let k = 0; k < 15; k++) {
          const theta = k * 2.4,
            radius = size * (1.35 - 0.075 * k) * (0.65 + rand() * 0.6);
          const r = size * (0.65 + rand() * 0.65);
          block(
            palette[Math.floor(k / 4)],
            X + Math.cos(theta) * radius,
            size * (3.55 + k * 0.18 + rand() * 0.6),
            Z + Math.sin(theta) * radius,
            r,
            r * 1.13,
            r * 0.92,
            leaf,
          );
        }
      }
    }
  // Stylized Derzhprom: stepped wings, vertical glazing and elevated galleries.
  const stone = 0xb8b3a4,
    glazing = 0x314758;
  for (const side of [-1, 1]) {
    for (const [dx, z, width, height, depth] of [
      [25, 127, 20, 38, 31],
      [48, 123, 25, 30, 25],
      [76, 136, 24, 23, 42],
      [101, 134, 18, 15, 40],
      [39, 159, 19, 18, 16],
    ]) {
      const x = 370 + side * dx;
      block(stone, x, height / 2, z, width, height, depth);
      block(0xd7d3c8, x, height, z, width + 0.6, 0.6, depth + 0.6);
      for (let y = 2.8; y < height - 1; y += 3.1) {
        block(glazing, x, y, z, width + 0.12, 1.65, depth - 2);
        block(glazing, x, y, z, width - 2, 1.65, depth + 0.12);
      }
      for (let k = -width / 2 + 2; k < width / 2; k += 2.4)
        block(stone, x + k, height / 2, z + depth / 2, 0.39, height, 0.35);
      block(stone, x - (side * width) / 2, height / 2, z + 4, 1.1, height, 5);
      block(glazing, x - side * (width / 2 + 0.6), height / 2, z + 4, 0.15, height - 2, 3.6);
    }
    block(stone, 370 + side * 33, 13, 145, 7, 4, 17);
    block(glazing, 370 + side * 33, 13, 145, 7.2, 2, 17);
  }
  for (const [y, z] of [
    [14, 136],
    [25, 118],
  ]) {
    block(stone, 370, y, z, 32, 4.3, 5);
    block(glazing, 370, y, z, 31, 2.4, 5.2);
    for (let dx = -14; dx <= 14; dx += 2) block(stone, 370 + dx, y, z, 0.24, 3, 5.4);
  }
  // Central Park observation wheel, facing the avenue.
  const wheelWhite = 0xe7e0d3;
  function beam(x: number, y: number, z: number, length: number, width: number, angle: number) {
    const g = cube.clone().scale(length, width, width).rotateZ(angle);
    block(wheelWhite, x, y, z, 1, 1, 1, g);
    g.dispose();
  }
  for (const sign of [-1, 1]) {
    beam(630 + sign * 5, 14, 50, Math.hypot(28, 10), 0.92, Math.atan2(28, -sign * 10));
    block(wheelWhite, 630, 28, 50 + sign * 1.5, 1, 1, 1, new T.TorusGeometry(23, 0.34, 6, 80));
  }
  for (let n = 0; n < 24; n++) {
    const theta = (n * Math.PI) / 12,
      dx = 23 * Math.cos(theta),
      dy = 23 * Math.sin(theta);
    for (const sign of [-1, 1]) beam(630 + dx / 2, 28 + dy / 2, 50 + sign * 1.5, 23, 0.18, theta);
    block(0x294451, 630 + dx, 27 + dy, 50, 2.45, 2.1, 3.3);
    const cabin = [0xc4493d, 0xe0aa34, 0x3679a9][n % 3];
    block(cabin, 630 + dx, 27.98 + dy, 50, 2.62, 0.42, 3.55);
    block(cabin, 630 + dx, 26.25 + dy, 50, 2.54, 0.84, 3.45);
  }
  block(
    0x2169a5,
    630,
    28,
    50,
    1,
    1,
    1,
    new T.CylinderGeometry(2.6, 2.6, 4, 24).rotateX(Math.PI / 2),
  );
  block(
    0xf0be35,
    630,
    28,
    52.1,
    1,
    1,
    1,
    new T.CylinderGeometry(1.5, 1.5, 0.25, 24).rotateX(Math.PI / 2),
  );
  // South Station: paired clock towers, colonnade and recessed glass concourse.
  const signs: T.CanvasTexture[] = [];
  function panel(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    paint: (ctx: CanvasRenderingContext2D) => void,
  ) {
    const canvas = document.createElement('canvas');
    canvas.height = 160;
    canvas.width = Math.round((160 * w) / h);
    const ctx = canvas.getContext('2d')!;
    paint(ctx);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    signs.push(map);
    const mesh = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map, transparent: true }),
    );
    mesh.position.set(x, y, z);
    scene.add(mesh);
  }
  function sign(
    text: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    bg: string,
    fg = '#ffffff',
  ) {
    panel(x, y, z, w, h, (ctx) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, ctx.canvas.width, 160);
      ctx.fillStyle = fg;
      ctx.font = 'bold 106px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(text, ctx.canvas.width / 2, 118, ctx.canvas.width - 32);
    });
  }
  const limestone = 0xe2cfa8;
  block(limestone, 305, 6, 543, 104, 12, 34);
  block(0x445963, 305, 7, 560, 46, 12, 1);
  block(limestone, 305, 14, 552, 45, 3, 24);
  block(0x746a5a, 305, 15.7, 552, 47, 0.6, 25);
  sign('K H A R K I V', 305, 14, 564.1, 22, 2.8, '#e2cfa8', '#413632');
  for (let x = 285; x <= 325; x += 4) {
    block(0xefe2c7, x, 6.4, 563, 1.3, 12.8, 1.3, trunk);
    block(limestone, x, 12, 563, 1.9, 0.8, 1.9);
  }
  for (const side of [-1, 1]) {
    const x = 305 + side * 28;
    block(limestone, x, 13, 554, 12, 26, 16);
    block(0xcbb68f, x, 26, 554, 13, 1, 17);
    block(0x57726b, x, 28, 554, 1, 1, 1, new T.CylinderGeometry(3, 9, 4, 4).rotateY(Math.PI / 4));
    block(0xb49b68, x, 32, 554, 0.18, 5, 0.18, trunk);
    for (let n = -1; n <= 1; n++) block(glazing, x + n * 2.8, 9, 562, 1.45, 14, 0.25);
    for (let n = 0; n < 6; n++) block(glazing, 305 + side * (36 + 3.5 * n), 6, 560, 2.1, 8, 0.28);
    panel(x, 21, 562.2, 7, 7, (ctx) => {
      ctx.translate(80, 80);
      ctx.fillStyle = '#fcf1d4';
      ctx.strokeStyle = '#343f42';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(0, 0, 74, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#343f42';
      for (let i = 0; i < 12; i++) {
        ctx.fillRect(-2, -65, 4, 12);
        ctx.rotate(Math.PI / 6);
      }
      ctx.beginPath();
      ctx.moveTo(-31, -18);
      ctx.lineTo(0, 0);
      ctx.lineTo(44, -25);
      ctx.stroke();
    });
    for (let j = 0; j < 3; j++) {
      const bx = 305 + side * (12 + j * 12);
      block(0x805438, bx, 0.7, 576, 4, 0.16, 0.65);
      block(0x805438, bx, 1.12, 575.7, 4, 0.55, 0.12);
      for (const dx of [-1.55, 1.55]) block(0x39424b, bx + dx, 0.46, 576, 0.16, 0.52, 0.54);
    }
  }
  // Street-level landmarks face the carriageway.
  block(0x214d66, 678, 3.3, 279, 11, 0.38, 3);
  for (const x of [673, 683]) block(0x516573, x, 1.75, 279, 0.19, 3.1, 0.19);
  sign('University', 678, 3.35, 280.6, 10, 1.1, '#18518b');
  sign('M', 678, 5.1, 280.6, 2.3, 2.3, '#15714f');
  block(0x8a2e27, 808, 3.7, 178, 12, 0.24, 3);
  sign('BUFFET  PIZZA', 808, 4.25, 179.55, 12, 1.55, '#a12d25', '#fff0bd');
  sign('DERZHPROM', 409, 4.1, 167.2, 15, 1.55, '#344253');
  for (const [x, z, label] of [
    [418, 180, 'Svobody Sq.'],
    [678, 180, 'Sumska St.'],
    [288, 580, 'Pryvokzalnyi Sq.'],
  ] as const) {
    block(0x465057, x, 1.85, z, 0.13, 3.7, 0.13, trunk);
    sign(label, x, 3.4, z + 0.12, 5, 0.85, '#18518b');
  }
  const stops: { x: number; z: number; angle: number; id: string; horizontal: boolean }[] = [];
  for (let row = 0; row < 7; row++)
    for (let col = 0; col < 7; col++) {
      const x = 110 + 130 * col,
        z = 90 + 100 * row;
      // Place a signal to the right of each incoming lane.
      for (const [sx, sz] of [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ]) {
        if (row + sz < 0 || row + sz > 6 || col + sx < 0 || col + sx > 6) continue;
        const px = x + 10 * sx + 8.6 * sz,
          pz = z + 10 * sz - 8.6 * sx;
        block(0x39424b, px, 2.62, pz, 0.135, 5.24, 0.135, trunk);
        const lx = px - 3.4 * sz,
          lz = pz + 3.4 * sx;
        block(0x39424b, (px + lx) / 2, 5.17, (pz + lz) / 2, sx ? 0.1 : 3.4, 0.1, sx ? 3.4 : 0.1);
        block(0x141b21, lx, 4.38, lz, sx ? 0.32 : 0.65, 1.62, sx ? 0.65 : 0.32);
        block(
          0xb9bfbd,
          x + 11.6 * sx + 3.25 * sz,
          0.013,
          z + 11.6 * sz - 3.25 * sx,
          sx ? 0.19 : 6.2,
          0.012,
          sx ? 6.2 : 0.19,
        );
        // Shallow sun visors over each lens.
        for (let i = 0; i < 3; i++) {
          block(
            0x202931,
            lx + sx * 0.245,
            5.17 - i * 0.532,
            lz + sz * 0.245,
            sx ? 0.22 : 0.58,
            0.027,
            sx ? 0.58 : 0.22,
          );
        }
        stops.push({
          id: row + '-' + col,
          horizontal: !!sx,
          x: lx + 0.17 * sx,
          z: lz + 0.17 * sz,
          angle: Math.atan2(sx, sz),
        });
      }
    }
  // Each column holds one second of the cycle. All heads share a single draw call.
  function buildLights(plan: LightPlan) {
    const cycle = plan.colors.length,
      half = cycle / 2;
    const atlas = document.createElement('canvas');
    atlas.width = 96 * cycle;
    atlas.height = 240;
    const ctx = atlas.getContext('2d')!;
    ctx.fillStyle = '#10161b';
    ctx.fillRect(0, 0, atlas.width, atlas.height);
    // Seven-segment digits made of discrete LEDs, baked once for all signals.
    const masks = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
    function dot(x: number, y: number, r: number) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    function digit(n: number, x: number, y: number) {
      for (const [bit, dx, dy, horizontal] of [
        [1, -2, -4, 1],
        [2, 2, -4, 0],
        [4, 2, 0, 0],
        [8, -2, 4, 1],
        [16, -2, 0, 0],
        [32, -2, -4, 0],
        [64, -2, 0, 1],
      ]) {
        if (!(masks[n] & bit)) continue;
        for (let k = 0; k <= 4; k++)
          dot(x + 4.25 * (dx + k * horizontal), y + 4.25 * (dy + k * (1 - horizontal)), 1.92);
      }
    }
    for (let t = 0; t < cycle; t++) {
      const active = { red: 0, amber: 1, green: 2 }[plan.colors[t]];
      let end = t + 1;
      while (end < cycle && plan.colors[end] === plan.colors[t]) end++;
      const x = t * 96 + 48;
      for (let i = 0; i < 3; i++) {
        const y = 40 + i * 80;
        const bezel = ctx.createLinearGradient(x, y - 37, x, y + 37);
        bezel.addColorStop(0, '#65717a');
        bezel.addColorStop(0.5, '#253039');
        bezel.addColorStop(1, '#46515a');
        ctx.fillStyle = bezel;
        dot(x, y, 37);
        ctx.fillStyle = '#080e12';
        dot(x, y, 35);
        const lens = ctx.createRadialGradient(x - 9, y - 14, 1, x, y, 34);
        lens.addColorStop(0, ['#502326', '#47331c', '#163d32'][i]);
        lens.addColorStop(1, '#0a1014');
        ctx.fillStyle = lens;
        dot(x, y, 33);
        if (i !== active) {
          ctx.fillStyle = '#09101766';
          for (let dx = -30; dx <= 30; dx += 5)
            for (let dy = -30; dy <= 30; dy += 5)
              if (dx * dx + dy * dy < 940) dot(x + dx, y + dy, 1.7);
          continue;
        }
        ctx.fillStyle = ['#ff5046', '#ffbd37', '#42f49b'][i];
        if (plan.colors[t] === 'amber') {
          for (let dx = -30; dx <= 30; dx += 5)
            for (let dy = -30; dy <= 30; dy += 5)
              if (dx * dx + dy * dy <= 31 * 31) dot(x + dx, y + dy, 2.2);
        } else {
          for (let n = 0; n < 44; n++)
            dot(x + 32 * Math.cos((n * Math.PI) / 22), y + 32 * Math.sin((n * Math.PI) / 22), 1.9);
          const count = end - t;
          if (count === 10) digit(1, x - 20, y);
          digit(count % 10, x + (count === 10 ? 5 : count === 1 ? -8.5 : 0), y);
        }
      }
    }
    const texture = new T.CanvasTexture(atlas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.wrapS = T.RepeatWrapping;
    const faces = stops.map(({ x, z, angle, id, horizontal }) => {
      const face = new T.PlaneGeometry(0.64, 1.6).rotateY(angle).translate(x, 4.38, z);
      const uv = face.getAttribute('uv');
      const offset = plan.offsets[id] + (horizontal ? half : 0);
      for (let j = 0; j < uv.count; j++) uv.setX(j, (offset + uv.getX(j)) / cycle);
      return face;
    });
    const panels = new T.Mesh(mergeGeometries(faces), new T.MeshBasicMaterial({ map: texture }));
    scene.add(panels);
    return { texture, cycle };
  }
  let lights: ReturnType<typeof buildLights> | undefined;
  const surfaces = streetSurfaces();
  for (const [color, parts] of city) {
    const geometry = mergeGeometries(parts);
    const mesh = new T.Mesh(geometry, surfaces.material(color, geometry));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  city.clear();
  // Project the actual street geometry onto the same metre grid as the SVG.
  // Bake the static skyline into one shadow map shared by both cameras.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  sun.castShadow = true;
  sun.target.position.set(500, 0, 400);
  scene.add(sun.target);
  sun.position.set(900, 490, -100);
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -665,
    right: 665,
    top: 540,
    bottom: -540,
    near: 1,
    far: 1550,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.32;
  sun.shadow.bias = -0.00025;
  const survey = new T.OrthographicCamera(-500, 500, 400, -400, 1, 1000);
  survey.position.set(500, 600, 400);
  survey.up.set(0, 0, -1);
  survey.lookAt(500, 0, 400);
  const fog = scene.fog;
  scene.fog = null;
  sky.visible = false;
  renderer.setSize(1600, 1280, false);
  renderer.render(scene, survey);
  const snapshot = canvas.toDataURL('image/jpeg', 0.92);
  queueMicrotask(() => aerial(snapshot));
  scene.fog = fog;
  sky.visible = true;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.74;
  scene.environmentIntensity = 0.52;
  const car = new T.Group();
  scene.add(car);
  const paint = new T.MeshPhysicalMaterial({
      color: 0x829eb4,
      metalness: 0.42,
      roughness: 0.53,
      envMapIntensity: 0.16,
      clearcoat: 0.12,
      clearcoatRoughness: 0.49,
    }),
    glass = new T.MeshStandardMaterial({ color: 0x101926, metalness: 0.7, roughness: 0.17 }),
    black = new T.MeshStandardMaterial({ color: 0x101217 });
  function part(g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) {
    const o = new T.Mesh(g, m);
    o.position.set(x, y, z);
    car.add(o);
    return o;
  }
  function shell(rows: number[][], m: T.Material) {
    const v: number[] = [],
      idx: number[] = [];
    rows.forEach(([z, w, lo, hi], i) => {
      for (let k = 0; k <= 64; k++) {
        const t = (k * Math.PI) / 32,
          f = (u: number) => Math.sign(u) * Math.abs(u) ** 0.42;
        v.push(w * f(Math.cos(t)), (lo + hi + (hi - lo) * f(Math.sin(t))) / 2, z);
        const n = i * 65 + k;
        if (i && k) idx.push(n - 66, n - 65, n, n - 66, n, n - 1);
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return part(g, m);
  }
  const body = shell(
    [
      [-2.415, 0, 0.485, 0.49],
      [-2.411, 0.25, 0.29, 0.633],
      [-2.38, 0.49, 0.206, 0.685],
      [-2.314, 0.68, 0.18, 0.735],
      [-2.205, 0.813, 0.17, 0.795],
      [-2.04, 0.921, 0.169, 0.85],
      [-1.82, 0.986, 0.17, 0.915],
      [-1.5, 1, 0.17, 0.99],
      [0, 0.97, 0.16, 0.96],
      [1.46, 1.03, 0.17, 1.09],
      [1.82, 1.02, 0.18, 1.07],
      [2.12, 0.99, 0.22, 1.04],
      [2.28, 0.91, 0.3, 0.96],
      [2.297, 0.72, 0.34, 0.93],
      [2.3, 0, 0.62, 0.63],
    ],
    paint,
  );
  shell(
    [
      [-1.48, 0.48, 0.85, 0.97],
      [-1.36, 0.67, 0.84, 1.036],
      [-1.12, 0.741, 0.82, 1.17],
      [-0.81, 0.766, 0.82, 1.34],
      [-0.56, 0.78, 0.83, 1.44],
      [-0.24, 0.791, 0.842, 1.493],
      [0.075, 0.799, 0.846, 1.505],
      [0.34, 0.8, 0.85, 1.49],
      [0.88, 0.81, 0.89, 1.41],
      [1.91, 0.84, 0.92, 1.01],
    ],
    glass,
  );
  const red = new T.MeshBasicMaterial({ color: 0xff2436 });

  const radius = 0.38;
  const wheels: T.Group[] = [];
  const rubber = new T.MeshStandardMaterial({ color: 0x111215, roughness: 0.85 });
  const alloy = new T.MeshStandardMaterial({ color: 0xc8ced5, metalness: 0.6, roughness: 0.33 });
  const graphite = new T.MeshStandardMaterial({ color: 0x363d47, metalness: 0.4, roughness: 0.5 });
  const led = new T.MeshBasicMaterial({ color: 0xe2f2fc });
  const spoke = new T.BoxGeometry(0.022, 0.229, 0.034);
  const liner = new T.RingGeometry(0.378, 0.425, 64, 1, 0, Math.PI);
  const lip = new T.RingGeometry(0.425, 0.439, 64, 1, 0, Math.PI);
  const tire = new T.CylinderGeometry(radius, radius, 0.235, 64);
  const rim = new T.TorusGeometry(0.286, 0.014, 10, 64);
  const lastPosition = new T.Vector3();
  let rolling = false,
    lastYaw = 0;

  // The wheel hub is the origin. The tyre, rim and spokes share its local X axis.
  function wheel(side: number, axle: number) {
    const hub = new T.Group();
    hub.rotation.order = 'YXZ';
    hub.position.set(side * 0.93, radius, axle);
    car.add(hub);
    wheels.push(hub);
    function piece(g: T.BufferGeometry, m: T.Material, x: number) {
      const obj = new T.Mesh(g, m);
      obj.position.x = side * x;
      hub.add(obj);
      return obj;
    }
    piece(tire, rubber, 0).rotation.z = Math.PI / 2;
    piece(new T.CylinderGeometry(0.287, 0.287, 0.022, 64), black, 0.126).rotation.z = Math.PI / 2;
    piece(new T.TorusGeometry(0.343, 0.004, 6, 64), rubber, 0.118).rotation.y = Math.PI / 2;
    piece(new T.TorusGeometry(0.303, 0.006, 6, 64), graphite, 0.12).rotation.y = Math.PI / 2;
    piece(rim, alloy, 0.14).rotation.y = Math.PI / 2;
    piece(new T.CylinderGeometry(0.208, 0.208, 0.012, 48), graphite, 0.137).rotation.z =
      Math.PI / 2;
    piece(new T.CylinderGeometry(0.073, 0.073, 0.036, 32), alloy, 0.15).rotation.z = Math.PI / 2;
    piece(new T.CylinderGeometry(0.048, 0.048, 0.012, 32), black, 0.169).rotation.z = Math.PI / 2;
    for (let i = 0; i < 5; i++) {
      const theta = (i * Math.PI * 2) / 5;
      const lug = piece(new T.CylinderGeometry(0.009, 0.009, 0.009, 6), graphite, 0.171);
      lug.rotation.z = Math.PI / 2;
      lug.position.y = 0.059 * Math.cos(theta);
      lug.position.z = 0.059 * Math.sin(theta);
      for (const gap of [-0.033, 0.033]) {
        const blade = piece(spoke, alloy, 0.155);
        blade.position.setY(0.165 * Math.cos(theta) - gap * Math.sin(theta));
        blade.position.setZ(0.165 * Math.sin(theta) + gap * Math.cos(theta));
        blade.rotation.x = theta;
      }
    }
    // Valve stem and single bright lug make the rotation legible at cruising speed.
    piece(new T.SphereGeometry(0.017, 10, 8), black, 0.154).position.y = 0.282;
    piece(new T.BoxGeometry(0.012, 0.051, 0.014), alloy, 0.178).position.y = 0.017;
    part(liner, rubber, side * 1.035, radius, axle).rotation.y = (side * Math.PI) / 2;
    part(lip, paint, side * 1.035, radius, axle).rotation.y = (side * Math.PI) / 2;
  }

  // Rounded lower intake follows the front bumper.
  trim(
    [
      [-0.62, 0.347, -2.342],
      [-0.45, 0.312, -2.384],
      [0, 0.302, -2.405],
      [0.45, 0.312, -2.384],
      [0.62, 0.347, -2.342],
    ],
    0.062,
    black,
  );
  trim(
    [
      [-0.064, 0.626, -2.424],
      [0, 0.595, -2.425],
      [0.064, 0.626, -2.424],
    ],
    0.009,
    alloy,
  );
  for (const side of [-1, 1]) {
    // Trace panel gaps on the actual curved skin, including the lower sill.
    const ray = new T.Raycaster();
    function skin(y: number, z: number) {
      ray.set(new T.Vector3(side * 2, y, z), new T.Vector3(-side, 0, 0));
      const x = ray.intersectObject(body, false)[0]?.point.x ?? side * 0.96;
      return [x + side * 0.003, y, z];
    }
    function seam(path: number[][]) {
      const points: number[][] = [];
      for (let i = 1; i < path.length; i++) {
        const [y, z] = path[i - 1],
          [endY, endZ] = path[i];
        for (let j = 0; j < 8; j++)
          points.push(skin(y + ((endY - y) * j) / 8, z + ((endZ - z) * j) / 8));
      }
      const [y, z] = path[path.length - 1];
      points.push(skin(y, z));
      trim(points, 0.006, graphite);
    }
    seam([
      [0.94, -0.89],
      [0.72, -0.99],
      [0.33, -0.95],
      [0.265, -0.86],
      [0.26, 0.84],
      [0.33, 0.95],
      [0.66, 1.01],
      [0.9, 1.24],
      [1.02, 1.28],
    ]);
    seam([
      [0.946, 0.085],
      [0.73, 0.04],
      [0.26, 0.015],
    ]);
    for (const z of [-0.12, 0.855]) {
      const [x, y] = skin(0.814, z);
      part(new T.SphereGeometry(1, 20, 12), black, x, y, z).scale.set(0.015, 0.026, 0.112);
      part(new T.SphereGeometry(1, 20, 12), alloy, x + side * 0.012, y, z).scale.set(
        0.01,
        0.014,
        0.093,
      );
    }
    wheel(side, -1.46);
    wheel(side, 1.45);
    part(new T.SphereGeometry(0.12), paint, side * 1.012, 1, -0.85).scale.set(1.4, 0.55, 1);
    // Mirror stalk, lower housing and recessed reflective insert.
    trim(
      [
        [side * 0.824, 0.955, -0.885],
        [side * 0.89, 0.973, -0.86],
        [side * 1.016, 0.975, -0.85],
      ],
      0.028,
      black,
    );
    part(new T.SphereGeometry(1, 24, 12), black, side * 1.022, 0.981, -0.839).scale.set(
      0.155,
      0.051,
      0.115,
    );
    part(new T.SphereGeometry(1, 24, 12), glass, side * 1.025, 1, -0.768).scale.set(
      0.14,
      0.053,
      0.051,
    );
    part(new T.SphereGeometry(1, 24, 12), alloy, side * 1.026, 1, -0.753).scale.set(
      0.125,
      0.043,
      0.044,
    );
    const lens = [
      [side * 0.38, 0.638, -2.396],
      [side * 0.58, 0.66, -2.357],
      [side * 0.74, 0.701, -2.268],
      [side * 0.873, 0.77, -2.08],
    ];
    trim(lens, 0.058, glass);
    trim(
      lens.map(([x, y, z]) => [x, y + 0.029, z - 0.045]),
      0.014,
      led,
    );
    trim(
      [
        [side * 0.68, 0.62, -2.34],
        [side * 0.754, 0.655, -2.293],
        [side * 0.83, 0.721, -2.19],
      ],
      0.009,
      led,
    );
    trim(
      [
        [side * 0.728, 0.315, -2.272],
        [side * 0.78, 0.394, -2.23],
        [side * 0.804, 0.515, -2.19],
      ],
      0.037,
      black,
    );
    part(new T.BoxGeometry(0.045, 0.055, 2.05), black, side * 0.96, 0.23, 0);
    part(new T.BoxGeometry(0.25, 0.03, 0.05), red, side * 0.64, 0.38, 2.255);
  }
  // Taper the lip into the shoulders of the boot.
  part(new T.SphereGeometry(1, 64, 16), glass, 0, 1.026, 2.135).scale.set(0.87, 0.027, 0.118);
  function trim(points: number[][], radius: number, material: T.Material) {
    const curve = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)));
    return part(new T.TubeGeometry(curve, 40, radius, 8, false), material);
  }
  const light = new T.MeshBasicMaterial({ color: 0xff8779 });
  light.color.setRGB(1.1, 0.075, 0.038);
  const strip = [
    [-0.99, 0.84, 1.97],
    [-0.92, 0.86, 2.23],
    [-0.74, 0.87, 2.305],
    [0, 0.83, 2.33],
    [0.74, 0.87, 2.305],
    [0.92, 0.86, 2.23],
    [0.99, 0.84, 1.97],
  ];
  trim(strip, 0.074, glass);
  trim(
    strip.map(([x, y, z]) => [x, y, z + 0.065]),
    0.018,
    red,
  );
  trim(
    strip.map(([x, y, z]) => [x, y + 0.005, z + 0.08]),
    0.006,
    light,
  );
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      part(
        new T.BoxGeometry(0.028, 0.048, 0.012),
        red,
        side * (0.51 + i * 0.041),
        0.82,
        2.37 - i * 0.005,
      ).rotation.z = side * -0.33;
    }
    trim(
      [
        [side * 0.92, 0.72, 2.22],
        [side * 0.84, 0.48, 2.29],
        [side * 0.72, 0.37, 2.305],
        [side * 0.33, 0.35, 2.316],
      ],
      0.012,
      glass,
    );
    trim(
      [
        [side * 0.79, 1.016, -1.22],
        [side * 0.69, 1.42, -0.55],
        [side * 0.67, 1.485, 0.31],
        [side * 0.76, 1.32, 1.02],
        [side * 0.84, 1.07, 1.74],
      ],
      0.028,
      paint,
    );
    trim(
      [
        [side * 0.73, 0.775, -2.06],
        [side * 0.7, 1, -1.54],
        [side * 0.68, 1.01, -1.18],
      ],
      0.015,
      alloy,
    );
  }
  const plate = document.createElement('canvas');
  plate.width = 512;
  plate.height = 128;
  const label = plate.getContext('2d')!;
  label.fillStyle = '#101821';
  label.fillRect(0, 0, 512, 128);
  label.strokeStyle = '#8396a5';
  label.lineWidth = 4;
  label.strokeRect(5, 5, 502, 118);
  label.fillStyle = '#b8c2ce';
  for (const x of [24, 488]) {
    label.beginPath();
    label.arc(x, 64, 6, 0, Math.PI * 2);
    label.fill();
  }
  label.fillStyle = '#eefaff';
  label.textAlign = 'center';
  label.font = 'bold 74px Arial';
  label.fillText('ArtemLeo', 256, 91);
  const tag = new T.CanvasTexture(plate);
  tag.colorSpace = T.SRGBColorSpace;
  part(new T.BoxGeometry(0.545, 0.157, 0.04), glass, 0, 0.51, 2.315);
  part(new T.PlaneGeometry(0.5, 0.125), new T.MeshBasicMaterial({ map: tag }), 0, 0.51, 2.337);
  trim(
    [
      [-0.075, 0.739, 2.31],
      [0, 0.681, 2.315],
      [0.075, 0.739, 2.31],
    ],
    0.012,
    alloy,
  );
  let parkingAngle = 0,
    parkingTime = duration,
    departure = 0,
    lift = 0;
  let previousState: string | undefined;
  const shade = document.createElement('canvas');
  shade.width = shade.height = 128;
  const ctx = shade.getContext('2d')!;
  const fade = ctx.createRadialGradient(64, 64, 20, 64, 64, 64);
  fade.addColorStop(0, '#030818ea');
  fade.addColorStop(0.55, '#03081888');
  fade.addColorStop(1, '#03081800');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 128);
  const shadow = new T.CanvasTexture(shade);
  part(
    new T.PlaneGeometry(3.7, 7),
    new T.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false }),
    0,
    0.04,
    0,
  ).rotation.x = -Math.PI / 2;
  const contact = new T.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false });
  for (const wheel of wheels)
    part(
      new T.PlaneGeometry(0.58, 1.08),
      contact,
      wheel.position.x,
      0.048,
      wheel.position.z,
    ).rotation.x = -Math.PI / 2;
  // Play the timestamped samples slightly behind the server to absorb polling jitter.
  type Sample = { x: number; y: number; time: number; heading_deg: number; remaining: number };
  const queue: Sample[] = [];
  let sequence = -1,
    destination = '',
    clockOffset = 0,
    view = 0,
    lastReport = 0,
    remaining = 0;
  let angle = 0,
    prev = performance.now(),
    frame = 0;
  const base = new T.Vector3();
  const curb = new T.Vector3();
  let yaw = 0,
    pitch = 0,
    mode = cameraMode();
  let lastX = 0,
    lastY = 0;
  const events = new AbortController();
  const options = { signal: events.signal };
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  canvas.title = 'Drag to orbit · Double-click to reset';
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
    },
    options,
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!canvas.hasPointerCapture(e.pointerId)) return;
      yaw -= ((e.clientX - lastX) * 2 * Math.PI) / Math.min(480, canvas.clientWidth * 0.75);
      pitch = T.MathUtils.clamp(pitch + (e.clientY - lastY) * 0.012, -0.65, 4);
      lastX = e.clientX;
      lastY = e.clientY;
    },
    options,
  );
  canvas.addEventListener('lostpointercapture', () => (canvas.style.cursor = 'grab'), options);
  canvas.addEventListener(
    'dblclick',
    () => {
      yaw = pitch = 0;
    },
    options,
  );
  const amber = new T.MeshBasicMaterial({ color: 0xffac25 });
  const indicators = [-1, 1].map((side) => ({
    side,
    front: trim(
      [
        [side * 0.62, 0.703, -2.392],
        [side * 0.75, 0.74, -2.318],
        [side * 0.89, 0.8, -2.127],
      ],
      0.025,
      amber,
    ),
    rear: trim(
      [
        [side * 0.57, 0.865, 2.404],
        [side * 0.745, 0.878, 2.394],
        [side * 0.89, 0.87, 2.342],
        [side * 0.982, 0.846, 2.23],
      ],
      0.026,
      amber,
    ),
  }));
  let blinkStart = 0,
    blinkSide = 0;
  function draw(now: number) {
    const dt = Math.min(0.1, (now - prev) / 1000);
    prev = now;
    const c = read(),
      moving = c && ['driving', 'paused'].includes(c.state);
    const driving = c?.state === 'driving';
    const newTrip = driving && previousState !== 'driving' && previousState !== 'paused';

    if (
      newTrip ||
      !c ||
      !driving ||
      c.destination_id !== destination ||
      c.last_sequence < sequence
    ) {
      queue.length = 0;
      remaining = c?.remaining ?? 0;
      base.set(c?.x ?? 418, 0, c?.y ?? 190);
      destination = c?.destination_id ?? '';
      sequence = c?.last_sequence ?? -1;
    }
    if (c && driving && c.last_sequence !== sequence && c.last_seen) {
      const time = Date.parse(c.last_seen);
      // Do not interpolate over time spent waiting at the light.
      const previous = queue.at(-1);
      if (previous && time - previous.time > 1800) queue.length = 0;
      if (!queue.length) {
        clockOffset = now - time;
        queue.push({
          x: base.x,
          y: base.z,
          time: time - 500,
          remaining,
          heading_deg: c.heading_deg,
        });
      }
      queue.push({ ...c, time });
      sequence = c.last_sequence;
    }
    const playback = now - clockOffset - 850;
    while (queue.length > 2 && queue[1].time <= playback) queue.shift();
    let heading = c?.heading_deg ?? 0;
    if (queue.length >= 2) {
      const [a, b] = queue;
      const t = T.MathUtils.clamp((playback - a.time) / Math.max(1, b.time - a.time), 0, 1);
      base.set(T.MathUtils.lerp(a.x, b.x, t), 0, T.MathUtils.lerp(a.y, b.y, t));
      heading = b.heading_deg;
      remaining = T.MathUtils.lerp(a.remaining, b.remaining, t);
    }
    angle = (-heading * Math.PI) / 180;
    car.position.copy(base);
    const plan = lightPlan();
    if (!lights && plan) lights = buildLights(plan);
    if (lights)
      lights.texture.offset.x = (Math.floor(Date.now() / 1000) % lights.cycle) / lights.cycle;
    // Round the lane itself. Both the position and yaw follow the same quadratic.
    let side = 0;
    const lane = 3.25;
    car.position.x += lane * Math.cos(angle);
    car.position.z -= lane * Math.sin(angle);
    if (c && moving) {
      for (const k of [c.route_index - 1, c.route_index]) {
        if (k < 1 || k + 1 >= c.route.length) continue;
        const a = node(c.route[k - 1]),
          b = node(c.route[k]),
          d = node(c.route[k + 1]);
        const ix = Math.sign(b.x - a.x),
          iz = Math.sign(b.y - a.y);
        const ox = Math.sign(d.x - b.x),
          oz = Math.sign(d.y - b.y);
        const cross = ix * oz - iz * ox;
        if (!cross) continue;
        const x = base.x - b.x,
          z = base.z - b.y;
        const along = x * (ix + ox) + z * (iz + oz);
        if (along < -32 || along > 14) continue;
        side = cross;
        if (along < -14) break;
        const t = (along + 14) / 28,
          u = 1 - t;
        const span = 14 - lane * cross;
        car.position.x = b.x - lane * (iz + oz) + span * (ox * t * t - ix * u * u);
        car.position.z = b.y + lane * (ix + ox) + span * (oz * t * t - iz * u * u);
        angle = Math.atan2(-(ix * u + ox * t), -(iz * u + oz * t));
        break;
      }
    }
    const parked = c?.state === 'parked' && !!c.destination_id;
    if (parked) {
      parkingAngle = angle;
      curb.copy(base);
      parkingTime = previousState === 'arrived' ? 0 : Math.min(duration, parkingTime + dt);
      departure = 1;
    } else {
      parkingTime = duration;
      if (!moving) departure = 0;
    }
    previousState = c?.state;
    const pose = parkingPose(parkingTime);
    let turn = pose.turn;
    if (departure) {
      const t = T.MathUtils.clamp(base.distanceTo(curb) / 24, 0, 1);
      const slope = (6 * t * (1 - t)) / 24;
      departure = 1 - t * t * (3 - 2 * t);
      car.position.add(
        new T.Vector3((pose.x - lane) * departure, 0, pose.z * departure).applyAxisAngle(
          new T.Vector3(0, 1, 0),
          parkingAngle,
        ),
      );
      if (!parked) {
        turn = Math.atan2(2.9 * slope, 1 + 15.5 * slope);
        side = -1;
      }
    }
    car.rotation.y = angle + turn;
    if (pose.status) side = 1;
    if (side !== blinkSide) {
      blinkStart = now;
      blinkSide = side;
    }
    const flash = (now - blinkStart) % 800 < 420 ? side : 0;
    for (const pair of indicators) pair.front.visible = pair.rear.visible = pair.side === flash;
    // Estimate curvature from the displayed pose, including reverse parking.
    const inMotion = driving || !!pose.status;
    const distance = car.position.distanceTo(lastPosition);
    const yawChange = car.rotation.y - lastYaw;
    const travel = pose.status?.gear === 'R' ? -distance : distance;
    const curvature =
      rolling && inMotion && distance > 0.0001
        ? Math.atan2(Math.sin(yawChange), Math.cos(yawChange)) / travel
        : 0;
    for (const wheel of wheels) {
      const lateral = Math.max(0.5, 1 + curvature * wheel.position.x);
      const front = wheel.position.z < 0;
      const steer = front ? Math.atan2(2.91 * curvature, lateral) : 0;
      wheel.rotation.y = T.MathUtils.clamp(steer, -0.55, 0.55);
      if (rolling && inMotion) {
        // Five repeating spoke pairs alias backwards beyond half a pitch per frame.
        const roll = (travel * lateral) / (radius * Math.cos(steer));
        wheel.rotation.x -= T.MathUtils.clamp(roll, -0.48, 0.48);
      }
    }
    lastYaw = car.rotation.y;
    lastPosition.copy(car.position);
    rolling = inMotion;
    if (now - lastReport > 40 && c) {
      onParking(pose.status);
      report({
        remaining: moving ? Math.max(1, Math.ceil(remaining)) : 0,
        x: car.position.x,
        y: car.position.z,
        heading_deg: (-car.rotation.y * 180) / Math.PI,
      });
      lastReport = now;
    }
    view = T.MathUtils.damp(view, moving ? 1 : 0, 4, dt);
    if (mode !== cameraMode()) {
      mode = cameraMode();
      yaw = pitch = 0;
    }
    lift = T.MathUtils.damp(lift, cameraMode() === 1 ? 1 : 0, 4, dt);
    camera.position
      .set(
        0,
        1.92 + view + lift * 12 + pitch,
        Math.max(6.35 + view * 1.45, 4.3 / camera.aspect) * (1 - 0.92 * lift),
      )
      .applyAxisAngle(new T.Vector3(0, 1, 0), angle + yaw)
      .add(car.position);
    camera.lookAt(car.position.x, 1.29, car.position.z);
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
    frame = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(() => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (w * h) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  });
  observer.observe(canvas);
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    events.abort();
    observer.disconnect();
    scene.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    for (const sign of signs) sign.dispose();
    lights?.texture.dispose();
    surfaces.dispose();
    tag.dispose();
    shadow.dispose();
    env.dispose();
    sun.shadow.dispose();
    renderer.dispose();
  };
}
