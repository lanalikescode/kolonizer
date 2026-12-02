// Static board topology for the standard 19-hex board. Computed once.
// Hexes are pointy-top, axial coordinates, unit size.

const SQRT3 = Math.sqrt(3);

function build() {
  const hexes = [];
  for (let r = -2; r <= 2; r++) {
    for (let q = -2; q <= 2; q++) {
      if (Math.abs(q + r) > 2) continue;
      hexes.push({ q, r, x: SQRT3 * (q + r / 2), y: 1.5 * r });
    }
  }

  const vertices = []; // {x, y}
  const vkey = new Map();
  const hexVertices = hexes.map(h => {
    const vs = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 90);
      const x = h.x + Math.cos(a), y = h.y + Math.sin(a);
      const k = `${Math.round(x * 1000) | 0},${Math.round(y * 1000) | 0}`;
      let id = vkey.get(k);
      if (id === undefined) {
        id = vertices.length;
        vkey.set(k, id);
        vertices.push({ x, y });
      }
      vs.push(id);
    }
    return vs;
  });

  const edges = []; // [v1, v2]
  const ekey = new Map();
  const hexEdges = hexVertices.map(vs => {
    const es = [];
    for (let i = 0; i < 6; i++) {
      const a = vs[i], b = vs[(i + 1) % 6];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      let id = ekey.get(k);
      if (id === undefined) {
        id = edges.length;
        ekey.set(k, id);
        edges.push([Math.min(a, b), Math.max(a, b)]);
      }
      es.push(id);
    }
    return es;
  });

  const V = vertices.length, E = edges.length;
  const vertexHexes = Array.from({ length: V }, () => []);
  hexVertices.forEach((vs, h) => vs.forEach(v => vertexHexes[v].push(h)));
  const vertexEdges = Array.from({ length: V }, () => []);
  const vertexNeighbors = Array.from({ length: V }, () => []);
  edges.forEach(([a, b], e) => {
    vertexEdges[a].push(e); vertexEdges[b].push(e);
    vertexNeighbors[a].push(b); vertexNeighbors[b].push(a);
  });
  const edgeHexes = Array.from({ length: E }, () => []);
  hexEdges.forEach((es, h) => es.forEach(e => edgeHexes[e].push(h)));

  const hexNeighbors = hexes.map((h, i) =>
    hexes.map((o, j) => j).filter(j => j !== i &&
      Math.hypot(hexes[j].x - h.x, hexes[j].y - h.y) < SQRT3 + 0.01));

  // Coastal edges, ordered clockwise around the board.
  const coastal = [];
  for (let e = 0; e < E; e++) if (edgeHexes[e].length === 1) coastal.push(e);
  const mid = e => {
    const [a, b] = edges[e];
    return { x: (vertices[a].x + vertices[b].x) / 2, y: (vertices[a].y + vertices[b].y) / 2 };
  };
  coastal.sort((a, b) => {
    const ma = mid(a), mb = mid(b);
    return Math.atan2(ma.y, ma.x) - Math.atan2(mb.y, mb.x);
  });
  // Standard-ish port spacing around 30 coastal edges.
  const portEdges = [0, 3, 7, 10, 13, 17, 20, 23, 27].map(i => coastal[i]);

  return {
    hexes, vertices, edges, hexVertices, hexEdges, vertexHexes, vertexEdges,
    vertexNeighbors, edgeHexes, hexNeighbors, coastal, portEdges,
    H: hexes.length, V, E,
  };
}

export const GEO = build();
