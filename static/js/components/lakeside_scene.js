import * as T from '../../vendor/three/three.module.min.js';
import { avatarStyles, createBuilder, lanternTexture, makeAvatar } from './quay_scene.js';

export function mountLakeside(stage) {
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.domElement.setAttribute('aria-hidden', 'true');

  const scene = new T.Scene();
  const mesh = createBuilder();
  scene.background = new T.Color(0x182536);
  const camera = new T.PerspectiveCamera(40, 1, 0.1, 90);
  scene.add(new T.HemisphereLight(0xf4d8b6, 0x475d85, 1.35));
  const lanternLight = new T.PointLight(0xffb769, 24, 16);
  lanternLight.position.set(2.4, 2.6, 0.4);
  scene.add(lanternLight);
  const moonlight = new T.DirectionalLight(0xb1caf2, 0.9);
  moonlight.position.set(-4, 6, -12);
  scene.add(moonlight);

  mesh(scene, 'box', 0x173d50, 0, -0.58, -14, 85, 0.2, 60);
  mesh(scene, 'box', 0x283e3b, 0, -0.33, -28, 77, 0.32, 12);
  for (let i = 0; i < 13; i += 1) {
    mesh(scene, 'leaves', 0x29394c + (i % 3) * 0x080705,
      i * 5.4 - 34, -0.1, -31 + (i % 2) * 4, 7.5, 4 + (i % 4) * 1.25, 4.5);
  }
  for (let i = 0; i < 60; i += 1) {
    const x = (i * 73 % 193) / 2.8 - 34;
    const y = 4.8 + (i * 31 % 89) / 8;
    const size = i % 4 === 0 ? 0.051 : 0.031;
    mesh(scene, 'ball', i % 5 === 0 ? 0xf7ce9a : 0xe0ecff, x, y, -33, size, size, size, true);
  }
  mesh(scene, 'ball', 0xffdb9c, -8, 8.8, -28, 0.8, 0.8, 0.8, true);

  const ripples = [];
  for (let i = 0; i < 65; i += 1) {
    const x = (i * 37 % 133) / 4.1 - 16;
    const z = -4 - (i * 13 % 93) / 4.7;
    const gold = i % 4 === 0;
    const line = mesh(scene, 'box', gold ? 0xae815d : 0x4a7387, x, -0.471, z,
      0.28 + (i % 7) * 0.16, 0.012, 0.04, gold);
    ripples.push({ line, x });
  }

  for (let i = 0; i < 17; i += 1) {
    mesh(scene, 'box', [0x92674f, 0x805941, 0x9f7655][i % 3],
      0, -0.055, i * 0.32 - 1.92, 5.15, 0.18, 0.3);
  }
  for (const x of [-2.35, 2.35]) {
    for (const z of [-1.72, 0.35, 2.68]) {
      mesh(scene, 'cylinder', 0x674739, x, 0.14, z, 0.15, 1.22, 0.15);
    }
  }

  mesh(scene, 'box', 0x704338, 0, 0.46, -0.15, 3.15, 0.16, 0.85);
  mesh(scene, 'box', 0xaa7050, 0, 0.93, -0.61, 3.15, 0.35, 0.12);
  for (const x of [-1.38, 1.38]) {
    mesh(scene, 'box', 0x78523e, x, 0.25, -0.14, 0.14, 0.46, 0.67);
  }
  const pair = avatarStyles.map((style, i) => {
    const direction = i === 0 ? 1 : -1;
    const avatar = makeAvatar(scene, mesh, style);
    avatar.root.position.set(-direction * 0.62, 0.13, 0.08);
    avatar.root.rotation.y = direction * 0.43;
    avatar.body.position.y = -0.14;
    for (const foot of avatar.feet) {
      mesh(avatar.body, 'ball', 0x435151, foot.position.x, 0.51, 0.22, 0.14, 0.14, 0.28);
      foot.position.y = 0.29;
      foot.position.z = 0.44;
      foot.rotation.x = Math.PI / 2;
    }
    for (const arm of avatar.arms) arm.position.z = 0.09;
    return { avatar, direction };
  });

  const glow = lanternTexture();
  const glowMaterial = new T.SpriteMaterial({
    map: glow, color: 0xffa950, transparent: true,
    depthWrite: false, blending: T.AdditiveBlending,
  });
  const lanterns = [[2.12, 1.1, -0.26], [-2.02, 0.62, 1.31], [-2.27, 1.38, -1.7]];
  for (const [x, y, z] of lanterns) {
    mesh(scene, 'cylinder', 0x674538, x, y / 2, z, 0.055, y, 0.055);
    mesh(scene, 'box', 0xcf7e4d, x, y, z, 0.26, 0.36, 0.26);
    mesh(scene, 'box', 0xffbe63, x, y, z + 0.135, 0.19, 0.29, 0.045, true);
    const halo = new T.Sprite(glowMaterial);
    halo.position.set(x, y, z);
    halo.scale.setScalar(2.6);
    scene.add(halo);
  }

  stage.append(renderer.domElement);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame;
  function draw(ms = 0) {
    const time = reducedMotion.matches ? 0 : ms / 1000;
    camera.position.set(1.1 + Math.sin(time * 0.22) * 0.22, 2.15, 6.7);
    camera.lookAt(0, 1.08, -0.9);
    for (const { line, x } of ripples) {
      line.position.x = x + Math.sin(time * 1.4 + x) * 0.15;
    }
    for (const { avatar, direction } of pair) {
      avatar.root.rotation.y = direction * (0.43 + Math.sin(time * 0.72) * 0.055);
      avatar.body.position.y = -0.14 + Math.sin(time * 1.4 + direction) * 0.008;
    }
    renderer.render(scene, camera);
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    draw(performance.now());
  }
  function animate(ms) {
    draw(ms);
    frame = requestAnimationFrame(animate);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  resize();
  if (!reducedMotion.matches) frame = requestAnimationFrame(animate);

  return {
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      const materials = new Set();
      scene.traverse((object) => {
        if (object.material) materials.add(object.material);
      });
      materials.forEach((material) => material.dispose());
      glow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
