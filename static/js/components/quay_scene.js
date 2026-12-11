import * as T from '../../vendor/three/three.module.min.js';

const geos = {
  box: new T.BoxGeometry(1, 1, 1),
  ball: new T.SphereGeometry(1, 14, 10),
  cylinder: new T.CylinderGeometry(1, 1, 1, 12),
  leaves: new T.IcosahedronGeometry(1, 1),
  roof: new T.CylinderGeometry(0, 1, 1, 4),
};

const stalls = [
  ['bowling', -15, -1, 0xb05a4a], ['puzzle', -7.5, -1, 0x776b9b],
  ['cafe', 0, -1, 0x429172], ['stargazer', 7.5, -1, 0x557fb0],
  ['cinema', 15, -1, 0xb16b8b], ['workshop', 18.7, -1, 0x5d99a9],
  ['lakeside', -15, 1, 0xb68643], ['kayak', -18.7, 1, 0x487c81],
  ['meadows', -7.5, 1, 0x829450], ['pier', 0, 1, 0x497b9c],
  ['springs', 7.5, 1, 0x956d91], ['firepepper', 15, 1, 0xba5a3e],
  ['typing', 18.7, 1, 0x81629e],
];

export const avatarStyles = [
  { coat: 0x659a87, hair: 0x382d36, bun: true },
  { coat: 0xc48270, hair: 0x664735, bun: false },
];

export function createBuilder() {
  const materials = new Map();
  return (parent, shape, color, x, y, z, sx, sy, sz, emissive = false) => {
    const key = color + (emissive ? 'glow' : 'matte');
    if (!materials.has(key)) {
      materials.set(key, new T.MeshStandardMaterial({
        color, roughness: 0.9, emissive: emissive ? color : 0x000000,
        emissiveIntensity: emissive ? 0.9 : 0,
      }));
    }
    const mesh = new T.Mesh(geos[shape], materials.get(key));
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  };
}

export function buildQuay(locations, startX) {
  const scene = new T.Scene();
  scene.background = new T.Color(0x14303f);
  scene.fog = new T.FogExp2(0x173341, 0.026);
  const mesh = createBuilder();
  scene.add(new T.HemisphereLight(0xffe4bd, 0x7195ba, 2.1));
  const moonlight = new T.DirectionalLight(0xaccfff, 1.65);
  moonlight.position.set(-10, 12, 5);
  scene.add(moonlight);

  mesh(scene, 'box', 0x1b6b78, 0, -0.55, 0, 126, 0.3, 90);
  mesh(scene, 'box', 0x405f53, 0, -0.19, -19.5, 94, 0.65, 20);
  mesh(scene, 'box', 0x668376, 0, 0.05, -9.58, 94, 0.42, 0.42);
  mesh(scene, 'box', 0x644b3b, 0, -0.27, 0, 42, 0.5, 14.8);
  mesh(scene, 'box', 0xbe9369, 0, -0.047, 0, 40, 0.09, 10.2);

  for (let x = -19.5; x < 20; x += 0.75) {
    const plank = Math.round((x + 19.5) / 0.75) % 4;
    mesh(scene, 'box', [0xa97753, 0xb98a61, 0xc59a71, 0xbb8c63][plank], x, -0.012, 0, 0.72, 0.04, 10.1);
  }
  for (const side of [-1, 1]) {
    mesh(scene, 'box', 0x795642, 0, 0.14, side * 7.4, 42, 0.3, 0.26);
    for (let x = -19; x <= 19; x += 2) {
      mesh(scene, 'cylinder', 0x725042, x, 0.04, side * 7.45, 0.13, 1.5, 0.13);
    }
  }

  const glowTexture = lanternTexture();
  const lanterns = new T.SpriteMaterial({
    map: glowTexture, color: 0xffb459, transparent: true,
    blending: T.AdditiveBlending, depthWrite: false,
  });
  function lantern(parent, x, y, z, size) {
    mesh(parent, 'cylinder', 0x3f3531, x, y + size * 0.8, z, size * 0.26, size * 0.25, size * 0.26);
    mesh(parent, 'ball', 0xffbc60, x, y, z, size * 0.62, size * 0.8, size * 0.62, true);
    const glow = new T.Sprite(lanterns);
    glow.position.set(x, y, z);
    glow.scale.setScalar(size * 6);
    parent.add(glow);
  }

  for (let x = -18.75; x < 20; x += 7.5) {
    for (const z of [-4.55, 4.55]) {
      mesh(scene, 'cylinder', 0x433630, x, 1.51, z, 0.065, 3.02, 0.065);
      lantern(scene, x, 2.7, z, 0.24);
    }
    const string = new T.QuadraticBezierCurve3(
      new T.Vector3(x, 3, -4.55), new T.Vector3(x, 2.1, 0), new T.Vector3(x, 3, 4.55),
    );
    scene.add(new T.Line(
      new T.BufferGeometry().setFromPoints(string.getPoints(16)),
      new T.LineBasicMaterial({ color: 0x45352c }),
    ));
    for (let i = 1; i < 7; i += 1) {
      const p = string.getPoint(i / 7);
      lantern(scene, p.x, p.y - 0.12, p.z, 0.12);
    }
  }

  const byId = new Map(locations.map((location) => [location.id, location]));
  const stops = [];
  for (const [id, x, side, color] of stalls) {
    const stall = new T.Group();
    stall.position.set(x, 0, side * 5.3);
    stall.rotation.y = side > 0 ? Math.PI : 0;
    if (id === 'workshop' || id === 'typing' || id === 'kayak') stall.scale.x = 0.52;
    scene.add(stall);
    mesh(stall, 'box', 0x735644, 0, 0.09, 0, 4.7, 0.18, 3.5);
    mesh(stall, 'box', color, 0, 1.25, -0.8, 4.35, 2.35, 0.34);
    mesh(stall, 'box', 0xeab572, 0, 1.43, -0.56, 3.7, 1.32, 0.14, true);
    mesh(stall, 'box', 0x704b38, 0, 0.48, 0.65, 4.05, 0.75, 0.52);
    mesh(stall, 'box', 0xd8a47b, 0, 0.92, 0.65, 4.2, 0.15, 0.8);
    for (let i = -2; i <= 2; i += 1) {
      mesh(stall, 'box', i % 2 ? 0xf1d7af : color, i * 0.88, 2.48, 0.32, 0.88, 0.16, 2.95).rotation.x = 0.14;
      mesh(stall, 'box', i % 2 ? 0xf1d7af : color, i * 0.88, 2.28, 1.78, 0.87, 0.29, 0.08);
    }
    for (const corner of [-2.02, 2.02]) {
      mesh(stall, 'box', 0x644431, corner, 1.28, 1.3, 0.13, 2.55, 0.13);
      lantern(stall, corner, 2, 1.32, 0.19);
      mesh(stall, 'cylinder', 0xa87651, corner * 1.15, 0.18, 0.9, 0.27, 0.36, 0.27);
      mesh(stall, 'leaves', 0x487957, corner * 1.15, 0.52, 0.9, 0.38, 0.4, 0.37);
    }
    if (id === 'workshop') {
      mesh(stall, 'box', 0x254d52, 0, 1.49, 0.54, 2.1, 0.94, 0.28);
      mesh(stall, 'box', 0x8cf5d8, 0, 1.49, 0.69, 1.83, 0.7, 0.02, true);
      mesh(stall, 'box', 0x567c86, 0, 1.01, 0.86, 1.7, 0.08, 0.44);
    } else if (id === 'kayak') {
      mesh(stall, 'ball', 0xc77e40, 0, 1.19, 0.72, 2.14, 0.19, 0.26);
      mesh(stall, 'ball', 0x584033, 0, 1.34, 0.72, 1.47, 0.07, 0.2);
      for (const x of [-0.63, 0.63]) {
        mesh(stall, 'box', 0xe3c190, x, 1.47, 0.6, 0.09, 0.93, 0.08).rotation.z = -0.42;
        mesh(stall, 'ball', 0xf5a856, x + 0.19, 1.91, 0.6, 0.11, 0.24, 0.07);
      }
    } else if (id === 'typing') {
      for (const desk of [-1.04, 1.04]) {
        mesh(stall, 'box', 0x342b42, desk, 1.28, 0.55, 1.38, 0.62, 0.22);
        mesh(stall, 'box', 0xffce89, desk, 1.28, 0.69, 1.15, 0.43, 0.04, true);
        mesh(stall, 'box', 0xd4b3e2, desk, 1.01, 0.91, 1.22, 0.08, 0.42);
      }
    } else if (id === 'bowling') {
      mesh(stall, 'ball', 0x634585, -0.65, 1.18, 0.67, 0.22, 0.22, 0.22);
      for (const px of [0.15, 0.57, 0.99]) {
        mesh(stall, 'ball', 0xf4e5ce, px, 1.21, 0.66, 0.1, 0.23, 0.1);
        mesh(stall, 'cylinder', 0xaa594a, px, 1.32, 0.66, 0.069, 0.04, 0.069);
      }
    } else if (id === 'cafe') {
      for (const px of [-0.42, 0.35]) {
        mesh(stall, 'cylinder', 0xeee4d1, px, 1.02, 0.66, 0.21, 0.035, 0.21);
        mesh(stall, 'cylinder', 0xe0a671, px, 1.15, 0.66, 0.12, 0.26, 0.12);
        mesh(stall, 'cylinder', 0x855438, px, 1.285, 0.66, 0.1, 0.02, 0.1);
      }
    } else if (id === 'puzzle') {
      for (const [index, shade] of [0xb8819a, 0x7ca798, 0xe7c585].entries()) {
        const block = mesh(stall, 'box', shade, index * 0.42 - 0.42, 1.08, 0.65, 0.3, 0.24, 0.3);
        block.rotation.y = index * 0.37;
      }
    }
    if (id === 'stargazer') {
      mesh(stall, 'ball', 0x88a8b0, 0, 2.6, -0.4, 1, 0.72, 0.9);
    } else if (id === 'cinema') {
      mesh(stall, 'box', 0x3d3342, 0, 3, -0.42, 2.8, 1, 0.23);
      mesh(stall, 'box', 0xf7dbb0, 0, 3, -0.29, 2.58, 0.8, 0.04, true);
    } else if (side < 0) {
      const roof = mesh(stall, 'roof', color, 0, 2.83, -0.6, 2.9, 1, 1.4);
      roof.rotation.y = Math.PI / 4;
    }
    const loc = byId.get(id);
    if (loc) stops.push({ ...loc, x, z: side * 2.85, labelZ: side * 3.9 });
  }

  for (let i = 0; i < 24; i += 1) {
    const x = i * 3.7 - 45;
    const z = -10 - (i % 4) * 1.6;
    const height = 2 + (i % 5) * 0.45;
    mesh(scene, 'cylinder', 0x644e3e, x, height / 2, z, 0.16, height, 0.16);
    for (let j = 0; j < 3; j += 1) {
      mesh(scene, 'leaves', [0x3c7662, 0x55906e, 0x315f55][j],
        x + (j - 1) * 0.75, height + j * 0.34, z, 1.55, 1.14, 1.47);
    }
  }

  const glints = [];
  for (let i = 0; i < 54; i += 1) {
    const x = ((i * 43) % 122) / 2 - 30;
    const z = (i % 2 ? 1 : -1) * (8.5 + ((i * 17) % 90) / 12);
    const warm = i % 3 === 0;
    const ripple = mesh(scene, 'box', warm ? 0xb98d60 : 0x5499a1, x, -0.382, z,
      0.45 + (i % 7) * 0.23, 0.006, 0.055);
    glints.push({ ripple, x });
  }

  const [mayaStyle, liamStyle] = avatarStyles;
  const player = makeAvatar(scene, mesh, startX < 0 ? mayaStyle : liamStyle);
  player.root.position.set(startX, 0, 0);
  const partner = makeAvatar(scene, mesh, startX < 0 ? liamStyle : mayaStyle);
  partner.root.visible = false;
  // Each lantern matches the other person's coat.
  player.wingmate = makeWingmate(player.root, mesh, glowTexture, startX < 0 ? liamStyle : mayaStyle);
  partner.wingmate = makeWingmate(partner.root, mesh, glowTexture, startX < 0 ? mayaStyle : liamStyle);
  return { scene, player, partner, stops, glints, glowTexture };
}

function makeWingmate(parent, mesh, glowTexture, { bun }) {
  const color = bun ? 0x89f8cf : 0xffad94;
  const lantern = new T.Group();
  lantern.position.set(0.63, 1.37, -0.38);
  parent.add(lantern);
  const glow = new T.Sprite(new T.SpriteMaterial({
    map: glowTexture, color, transparent: true, blending: T.AdditiveBlending, depthWrite: false,
  }));
  glow.scale.setScalar(1.1);
  lantern.add(glow);
  mesh(lantern, 'leaves', color, 0, 0, 0, 0.115, 0.16, 0.115, true);
  return lantern;
}

export function lanternTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, 'rgba(255,255,255,0.9)');
  glow.addColorStop(0.3, 'rgba(255,255,255,0.32)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(canvas);
}

export function makeAvatar(scene, mesh, { coat, hair, bun }) {
  const root = new T.Group();
  scene.add(root);
  mesh(root, 'ball', 0x835e45, 0, 0.018, 0, 0.46, 0.018, 0.32);
  const body = new T.Group();
  root.add(body);
  mesh(body, 'ball', coat, 0, 0.92, 0, 0.36, 0.52, 0.25);
  mesh(body, 'ball', 0xffc89c, 0, 1.58, 0.02, 0.28, 0.3, 0.27);
  mesh(body, 'ball', hair, 0, 1.72, -0.045, 0.29, 0.2, 0.27);
  if (bun) mesh(body, 'ball', hair, 0, 1.86, -0.23, 0.16, 0.17, 0.15);
  for (const x of [-0.09, 0.09]) {
    mesh(body, 'ball', 0x3c343a, x, 1.573, 0.265, 0.025, 0.028, 0.016);
  }
  const feet = [-0.14, 0.14].map((x) => mesh(body, 'ball', 0x403741, x, 0.26, 0, 0.135, 0.27, 0.16));
  const arms = [-0.34, 0.34].map((x) => mesh(body, 'ball', coat, x, 0.91, 0, 0.14, 0.28, 0.15));
  return { root, body, feet, arms };
}
