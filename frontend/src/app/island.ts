// Shared outline in map metres. Leave room for the perimeter roads and curb bays.
const anchors = [
  [70, 65],
  [125, 38],
  [218, 61],
  [352, 16],
  [476, 39],
  [542, 62],
  [692, 21],
  [808, 55],
  [902, 47],
  [946, 123],
  [918, 230],
  [977, 332],
  [955, 417],
  [917, 478],
  [964, 631],
  [921, 707],
  [830, 751],
  [715, 719],
  [580, 774],
  [487, 757],
  [419, 722],
  [297, 767],
  [180, 730],
  [86, 721],
  [45, 643],
  [80, 537],
  [22, 432],
  [62, 354],
  [80, 281],
  [41, 161],
];
export const shore = anchors.flatMap(([x, y], index) => {
  const [u, v] = anchors[(index + 1) % anchors.length];
  return Array.from({ length: 16 }, (_, k) => {
    const t = k / 16,
      ripple = Math.sin(k * 1.41 + index) * 4 + Math.sin(k * 0.49) * 5;
    return [x + (u - x) * t + ripple, y + (v - y) * t + ripple * 0.65];
  });
});

export const parks = [
  [0, 2],
  [1, 0],
  [2, 5],
  [3, 0],
  [2, 2],
  [4, 3],
  [5, 2],
  [5, 5],
].map(([i, j]) => ({ x: 110 + i * 130, y: 90 + j * 100 }));
