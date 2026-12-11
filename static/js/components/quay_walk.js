import * as T from '../../vendor/three/three.module.min.js';
import { getFirstName, getPartnerUserId, getUserLabel } from '../state.js';
import { buildQuay } from './quay_scene.js';

const steps = {
  w: [0, -1], ArrowUp: [0, -1], s: [0, 1], ArrowDown: [0, 1],
  a: [-1, 0], ArrowLeft: [-1, 0], d: [1, 0], ArrowRight: [1, 0],
};
const stopDistance = 1.5;
const walkingGap = 1.1;
const lastPositions = new Map();

export function mountQuayWalk(stage, boot, invite, syncPosition) {
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const session = boot.world_session;
  const visitKey = session.session_id + '/' + boot.active_user_id;
  const startX = session.user_a_id === boot.active_user_id ? -1.1 : 1.1;
  const world = buildQuay(boot.locations, startX);
  const { scene, player, partner, stops, glints, glowTexture } = world;
  const remembered = lastPositions.get(visitKey);
  if (remembered) player.root.position.copy(remembered);
  const partnerName = getFirstName(getUserLabel(boot, getPartnerUserId(boot)));
  const camera = new T.PerspectiveCamera(44, 1, 0.1, 90);
  const center = player.root.position.clone();
  const target = new T.Vector3();
  const remote = new T.Vector3();
  const beside = new T.Vector3();
  const projected = new T.Vector3();
  const ray = new T.Raycaster();
  const ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const keys = new Set();
  const move = new T.Vector3();
  const controller = new AbortController();
  const listeners = { signal: controller.signal };
  let goal = null;
  let nearest = null;
  let disposed = false;
  let syncing = false;
  let frame;
  let previous = 0;
  let lastPresence = '';
  let walkSide = 0;
  let partnerSide = 0;
  let partnerHeading = 0;

  stage.innerHTML = `
    <div class="walk-viewport">
      <div class="walk-labels"></div>
      <div class="walk-presence" role="status">Looking for your partner…</div>
    </div>
    <div class="walk-toolbar">
      <div>
        <strong class="walk-stop" aria-live="polite">Find a stall</strong>
        <p>Click the boardwalk to use WASD or arrow keys. Tap the ground or a stall name to walk there.</p>
      </div>
      <div class="walk-actions">
        <button class="btn btn-outline walk-together" type="button" aria-pressed="false" disabled>Walk together</button>
        <button class="btn btn-primary walk-invite" type="button" disabled>Invite partner</button>
      </div>
    </div>
  `;
  const viewport = stage.querySelector('.walk-viewport');
  const labels = stage.querySelector('.walk-labels');
  const presence = stage.querySelector('.walk-presence');
  const stopName = stage.querySelector('.walk-stop');
  const inviteButton = stage.querySelector('.walk-invite');
  const walkButton = stage.querySelector('.walk-together');
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Lantern Quay 3D boardwalk. Use arrow keys or W A S D to walk.');
  viewport.prepend(canvas);

  const markers = stops.map((stop) => {
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'walk-landmark';
    label.textContent = stop.emoji + ' ' + stop.name;
    label.addEventListener('click', () => {
      setWalkSide(0);
      goal = new T.Vector3(stop.x, 0, stop.z);
      canvas.focus({ preventScroll: true });
    }, listeners);
    labels.append(label);
    return { stop, label };
  });
  const yourLabel = addNameplate(labels, 'You', 'walk-you');
  const partnerLabel = addNameplate(labels, partnerName, 'walk-partner');

  canvas.addEventListener('keydown', (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (steps[key]) {
      event.preventDefault();
      setWalkSide(0);
      keys.add(key);
      goal = null;
    }
    if (key === 'Enter' && nearest && !event.repeat) {
      event.preventDefault();
      inviteButton.click();
    }
  }, listeners);
  window.addEventListener('keyup', (event) => {
    keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key);
  }, listeners);
  canvas.addEventListener('blur', () => keys.clear(), listeners);
  canvas.addEventListener('click', (event) => {
    const bounds = canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((event.clientY - bounds.top) / bounds.height) * 2,
    ), camera);
    if (ray.ray.intersectPlane(ground, target)
        && Math.abs(target.x) <= 19 && Math.abs(target.z) <= 4.6) {
      setWalkSide(0);
      goal = target.clone();
    }
    canvas.focus({ preventScroll: true });
  }, listeners);
  walkButton.addEventListener('click', () => {
    if (walkSide) {
      setWalkSide(0);
    } else {
      goal = null;
      keys.clear();
      const pos = player.root.position;
      const lateral = (pos.x - remote.x) * Math.cos(partnerHeading)
        - (pos.z - remote.z) * Math.sin(partnerHeading);
      setWalkSide(lateral < 0 ? -1 : 1);
    }
  }, listeners);
  inviteButton.addEventListener('click', async () => {
    if (!nearest || inviteButton.disabled) return;
    inviteButton.disabled = true;
    try {
      await invite(nearest.id);
    } finally {
      inviteButton.disabled = !nearest;
    }
  }, listeners);

  function resize() {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  resize();

  function project(label, x, y, z, visible = true) {
    projected.set(x, y, z).project(camera);
    label.hidden = !visible || Math.abs(projected.x) > 0.91
      || Math.abs(projected.y) > 0.88 || Math.abs(projected.z) >= 1;
    if (label.hidden) return;
    label.style.left = ((projected.x + 1) * 50) + '%';
    label.style.top = ((1 - projected.y) * 50) + '%';
  }

  function updateLocal(dt) {
    move.set(0, 0, 0);
    for (const key of keys) {
      move.x += steps[key][0];
      move.z += steps[key][1];
    }
    const paired = walkSide && partner.root.visible;
    if (paired) {
      walkingPosition(partner.root.position, partnerHeading, walkSide, beside);
      move.subVectors(beside, player.root.position);
    } else if (goal) {
      move.subVectors(goal, player.root.position);
      if (move.lengthSq() < 0.018) {
        goal = null;
        move.set(0, 0, 0);
      }
    }
    const moving = move.lengthSq() > (paired ? 0.008 : 0);
    if (moving) {
      const speed = paired ? 6.8 : 4.3;
      const distance = goal || paired ? Math.min(move.length(), speed * dt) : speed * dt;
      player.root.rotation.y = paired && move.lengthSq() < 1.5 ? partnerHeading : Math.atan2(move.x, move.z);
      player.root.position.addScaledVector(move.normalize(), distance);
      player.root.position.x = T.MathUtils.clamp(player.root.position.x, -19, 19);
      player.root.position.z = T.MathUtils.clamp(player.root.position.z, -4.6, 4.6);
    }
    const pos = player.root.position;
    const stop = stops.find(({ x, z }) => Math.hypot(x - pos.x, z - pos.z) <= stopDistance);
    if (stop !== nearest) {
      nearest = stop;
      stopName.textContent = stop ? stop.name : 'Find a stall';
      inviteButton.disabled = !stop;
      inviteButton.textContent = stop ? 'Invite to ' + stop.name : 'Invite partner';
    }
    if (paired && !moving) player.root.rotation.y = partnerHeading;
    return moving;
  }

  async function exchangePosition() {
    if (syncing || disposed) return;
    syncing = true;
    try {
      const pos = player.root.position;
      const requestedSide = walkSide;
      const result = await syncPosition({ x: pos.x, z: pos.z, heading: player.root.rotation.y, side: requestedSide });
      if (disposed) return;
      if (result.partner) {
        remote.set(result.partner.x, 0, result.partner.z);
        partnerSide = result.partner.side || 0;
        partnerHeading = result.partner.heading || 0;
        if (!partner.root.visible) partner.root.position.copy(remote);
      } else {
        partnerSide = 0;
      }
      partner.root.visible = Boolean(result.partner);
      if (requestedSide === walkSide) walkSide = result.side ?? 0;
      updateWalkControls();
    } catch {
      if (!disposed) {
        partner.root.visible = false;
        walkSide = 0;
        updateWalkControls('Reconnecting to your partner…');
      }
    } finally {
      syncing = false;
    }
  }

  function setWalkSide(side) {
    if (side === walkSide) return;
    walkSide = side;
    updateWalkControls();
    exchangePosition();
  }

  function updateWalkControls(message) {
    walkButton.disabled = !partner.root.visible || Boolean(partnerSide);
    walkButton.textContent = walkSide ? 'Walk solo' : 'Walk together';
    walkButton.setAttribute('aria-pressed', String(Boolean(walkSide)));
    const status = message || (
      walkSide ? 'Walking beside ' + partnerName
      : partnerSide && partner.root.visible ? partnerName + ' is walking beside you'
      : partner.root.visible ? partnerName + ' is here' : 'Waiting for ' + partnerName
    );
    if (lastPresence !== status) {
      presence.textContent = status;
      lastPresence = status;
    }
  }

  function run(now) {
    frame = requestAnimationFrame(run);
    const dt = previous ? Math.min((now - previous) / 1000, 0.05) : 0;
    previous = now;
    const pos = player.root.position;
    if (partner.root.visible) {
      const destination = partnerSide
        ? walkingPosition(pos, player.root.rotation.y, partnerSide, beside)
        : remote;
      const inMotion = partner.root.position.distanceToSquared(destination) > 0.003;
      partner.root.rotation.y = partnerSide ? player.root.rotation.y : partnerHeading;
      partner.root.position.lerp(destination, 1 - Math.exp(-5 * dt));
      stride(partner, inMotion, now);
    }
    const moving = updateLocal(dt);
    stride(player, moving, now);
    player.wingmate.position.y = 1.37 + Math.sin(now / 380) * 0.10;
    partner.wingmate.position.y = 1.37 + Math.sin(now / 380 + Math.PI) * 0.10;
    for (const { ripple, x } of glints) {
      ripple.position.x = x + Math.sin(now / 900 + x) * 0.22;
    }
    center.lerp(pos, 1 - Math.exp(-5 * dt));
    camera.position.set(center.x + 0.4, 11.3, center.z + 12.2);
    camera.lookAt(center.x, 0.7, center.z - 0.5);
    renderer.render(scene, camera);
    for (const { stop, label } of markers) {
      project(label, stop.x, 3.15, stop.labelZ, Math.abs(stop.x - pos.x) < 12.5);
    }
    project(yourLabel, pos.x, 2.16, pos.z);
    project(partnerLabel, partner.root.position.x, 2.16, partner.root.position.z, partner.root.visible);
  }

  exchangePosition();
  const heartbeat = setInterval(exchangePosition, 1200);
  frame = requestAnimationFrame(run);
  return {
    dispose() {
      disposed = true;
      lastPositions.set(visitKey, player.root.position.clone());
      if (lastPositions.size > 12) lastPositions.delete(lastPositions.keys().next().value);
      cancelAnimationFrame(frame);
      clearInterval(heartbeat);
      controller.abort();
      observer.disconnect();
      const materials = new Set();
      const lines = [];
      scene.traverse((object) => {
        if (object.material) materials.add(object.material);
        if (object.isLine) lines.push(object.geometry);
      });
      materials.forEach((material) => material.dispose());
      lines.forEach((geometry) => geometry.dispose());
      glowTexture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

function walkingPosition(leader, heading, side, result) {
  const dx = Math.cos(heading) * walkingGap * side;
  const dz = -Math.sin(heading) * walkingGap * side;
  const fits = Math.abs(leader.x + dx) <= 19 && Math.abs(leader.z + dz) <= 4.6;
  const direction = fits ? 1 : -1;
  return result.set(
    T.MathUtils.clamp(leader.x + dx * direction, -19, 19), 0,
    T.MathUtils.clamp(leader.z + dz * direction, -4.6, 4.6),
  );
}

function addNameplate(parent, text, className) {
  const el = document.createElement('span');
  el.className = 'walk-nameplate ' + className;
  el.textContent = text;
  parent.append(el);
  return el;
}

function stride(avatar, moving, now) {
  const phase = moving ? Math.sin(now / 105) : 0;
  avatar.body.position.y = 0.035 * Math.abs(phase);
  avatar.feet.forEach((foot, index) => {
    const swing = phase * (index ? 1 : -1);
    foot.position.z = swing * 0.19;
    foot.position.y = 0.26 + Math.max(0, swing) * 0.11;
    avatar.arms[index].position.z = -swing * 0.14;
  });
}
