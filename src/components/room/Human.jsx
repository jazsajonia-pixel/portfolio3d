'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { BlobShadow, Interactive, Mug, actors, angleLerp, clamp01, smooth, useRoom } from './core';
import { MODEL } from './models';
import { BED_SIT, CAT_SPOT } from './Bedroom';
import { createHumanRig } from './humanRig';

// The desk and the things the person touches (room space; the desk group sits at DESK_ORIGIN).
export const DESK_TOP = 0.76;
export const DESK_ORIGIN = new THREE.Vector3(-2.58, 0, -0.3);
export const MOUSE_HOME = [0.32, 0.992, -0.46];
export const MUG_HOME = [0.36, 0.99, 0.42];
// The mug rests with its handle toward the sitter's left hand (+z in room space), so picking it up needs no spin.
export const MUG_REST_YAW = -Math.PI / 2;
const MUG_HANDLE = 0.058; // centre → handle grip, see core Mug

export const DESK_SIT = new THREE.Vector3(-1.8, 0, -0.36);
const DESK_STAND = new THREE.Vector3(-1.45, 0, -0.36);
const DESK_YAW = -Math.PI / 2;
const BED_APPROACH = new THREE.Vector3(BED_SIT.x, 0, -0.42);
const WINDOW_SPOT = new THREE.Vector3(-2.12, 0, 1.82);
const WINDOW_YAW = -Math.PI / 2 + 0.35; // looking out of the window, slightly toward the room
const HUB = new THREE.Vector3(-1.2, 0, 0.3);
// Walkways between the furniture. Every route goes spoke → hub → spoke, so paths stay clear of the desk, the bed
// and the notes table; a Catmull-Rom curve rounds the corners.
const SPOKES = {
  desk: [DESK_STAND],
  bed: [BED_APPROACH, new THREE.Vector3(-0.15, 0, 0.05)],
  window: [WINDOW_SPOT, new THREE.Vector3(-1.62, 0, 1.2)],
};

const WALK_SPEED = 0.95; // m/s, an unhurried indoor walk
const ACCEL = 1.1; // m/s²: eases into the first step and out of the last
const TURN_RATE = 3.2; // rad/s at most

const LINES = {
  desk: ['Shipping one more Qline fix.', 'Tests first, then the merge.', 'Hi. Use the arrows to look around.'],
  bed: ['Short break with the cat.', 'She reviews every build.'],
  window: ['Thinking it through away from the screen.', 'The screen is yours for now.'],
  walk: ['Back in a second.'],
};

const ACTIVITIES = [['type', 8], ['mouse', 6], ['type', 5], ['drink', 6.5], ['mouse', 7], ['stretch', 3.8], ['type', 6], ['think', 4.5], ['mouse', 5]];
const DRINK = { reach: [0.04, 0.16], take: [0.13, 0.19], lift: [0.2, 0.34], lower: [0.68, 0.8], release: [0.8, 0.86], back: [0.85, 0.98] };

const V = () => new THREE.Vector3();
function makePose() {
  return {
    pelvis: V(), lean: 0, twist: 0, hipYaw: 0, headYaw: 0, headPitch: 0, headRoll: 0,
    handL: V(), handR: V(), footL: V(), footR: V(), poleArmL: V().set(0.6, -1, -0.3), poleArmR: V().set(-0.6, -1, -0.3),
    palmL: V().set(-1, 0, 0), palmR: V().set(1, 0, 0), wristL: [0, 0, 0], wristR: [0, 0, 0], curlL: 0.3, curlR: 0.3, toeL: 0, toeR: 0,
  };
}
function setStanding(t, hipsY) {
  t.pelvis.set(0, hipsY, 0);
  t.lean = 0.02; t.twist = 0; t.hipYaw = 0; t.headYaw = 0; t.headPitch = 0; t.headRoll = 0;
  t.footL.set(0.11, 0.05, 0.02); t.footR.set(-0.11, 0.05, -0.01);
  t.handL.set(0.2, hipsY - 0.08, 0.02); t.handR.set(-0.2, hipsY - 0.08, 0.02);
  t.palmL.set(-1, 0, 0.1); t.palmR.set(1, 0, 0.1);
  t.poleArmL.set(0.4, -1, -0.6); t.poleArmR.set(-0.4, -1, -0.6);
  t.wristL = [0, 0, 0]; t.wristR = [0, 0, 0]; t.curlL = 0.35; t.curlR = 0.35;
}
function setSeated(t, seatY) {
  t.pelvis.set(0, seatY, -0.02);
  t.lean = 0.12; t.twist = 0; t.hipYaw = 0; t.headRoll = 0;
  t.footL.set(0.16, 0.05, 0.42); t.footR.set(-0.14, 0.05, 0.45);
  t.handL.set(0.2, seatY + 0.05, 0.3); t.handR.set(-0.2, seatY + 0.05, 0.3);
  t.palmL.set(0.1, -1, 0); t.palmR.set(-0.1, -1, 0);
  t.poleArmL.set(0.6, -1, -0.3); t.poleArmR.set(-0.6, -1, -0.3);
  t.wristL = [-0.15, 0, 0]; t.wristR = [-0.15, 0, 0]; t.curlL = 0.35; t.curlR = 0.35;
}
// Blend every field of `pose` toward `target`.
function lerpPose(pose, target, k) {
  ['pelvis', 'handL', 'handR', 'footL', 'footR', 'poleArmL', 'poleArmR', 'palmL', 'palmR'].forEach((key) => pose[key].lerp(target[key], k));
  ['lean', 'twist', 'hipYaw', 'headYaw', 'headPitch', 'headRoll', 'curlL', 'curlR', 'toeL', 'toeR'].forEach((key) => { pose[key] += (target[key] - pose[key]) * k; });
  ['wristL', 'wristR'].forEach((key) => { for (let i = 0; i < 3; i += 1) pose[key][i] += (target[key][i] - pose[key][i]) * k; });
}
const phase = (p, [a, b]) => smooth(clamp01((p - a) / (b - a)));

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const mouseWorld = new THREE.Vector3();
const mugDesk = new THREE.Vector3(DESK_ORIGIN.x + MUG_HOME[0], MUG_HOME[1] - 0.23 + 0.055, DESK_ORIGIN.z + MUG_HOME[2]);
const mugDeskQuat = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, MUG_REST_YAW);
const mugHandQuat = new THREE.Quaternion();
const tiltQuat = new THREE.Quaternion();

function roomToLocal(point, position, yaw, out) {
  return out.subVectors(point, position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw);
}

// Stride length of the walk clip (metres per loop), measured from the feet so the soles don't skate.
function measureStride(scene, mixer, action, rig) {
  if (!action) return 1.3;
  const clip = action.getClip();
  const foot = rig.bones.LeftFoot;
  const hips = rig.bones.Hips;
  const inverse = new THREE.Matrix4();
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i <= 48; i += 1) {
    action.time = (clip.duration * i) / 48;
    mixer.update(0);
    scene.updateWorldMatrix(true, true);
    inverse.copy(scene.matrixWorld).invert();
    const z = tmpA.setFromMatrixPosition(foot.matrixWorld).applyMatrix4(inverse).z - tmpB.setFromMatrixPosition(hips.matrixWorld).applyMatrix4(inverse).z;
    min = Math.min(min, z);
    max = Math.max(max, z);
  }
  rig.reset();
  return THREE.MathUtils.clamp(2 * (max - min), 0.8, 2);
}

// A smooth route through the walkway points, with arc-length lookups.
function makeRoute(points) {
  const unique = points.filter((point, index) => index === 0 || point.distanceToSquared(points[index - 1]) > 1e-4);
  if (unique.length < 2) unique.push(unique[0].clone().add(tmpA.set(0.001, 0, 0)));
  const curve = new THREE.CatmullRomCurve3(unique.map((point) => point.clone().setY(0)), false, 'centripetal', 0.5);
  curve.arcLengthDivisions = 120;
  return { curve, length: curve.getLength(), at: 0 };
}

// A rigged, textured teenager in a hoodie (CC0 character from Grab3D). Behaviour is a small state machine; the body
// is posed with two-bone IK every frame and cross-faded with the model's own walk cycle while moving between spots.
export default function Human({ Chair }) {
  const { reducedMotion, phaseRef } = useRoom();
  const gltf = useGLTF(MODEL('teen'), false, true);
  const { model, rig, mixer, walk, hipsRest, stride } = useMemo(() => {
    const scene = cloneSkinned(gltf.scene);
    scene.traverse((object) => {
      if (object.isMesh) {
        object.castShadow = true;
        object.receiveShadow = true;
        object.frustumCulled = false; // the armature is scaled, so the skinned bounds are unreliable
      }
    });
    const created = createHumanRig(scene);
    const animationMixer = new THREE.AnimationMixer(scene);
    const clip = gltf.animations.find((item) => item.name === 'walk') ?? gltf.animations[0];
    const action = clip ? animationMixer.clipAction(clip) : null;
    action?.play();
    const strideLength = measureStride(scene, animationMixer, action, created);
    return { model: scene, rig: created, mixer: animationMixer, walk: action, hipsRest: created.bones.Hips.position.clone(), stride: strideLength };
  }, [gltf]);
  const walkBuffer = useMemo(() => rig.snapshot(), [rig]);
  const hipsY = rig.measure.hipsY;
  const seatY = 0.6;
  // Mouth height when seated, measured from the rig, so the cup meets the lips on any character.
  const mouthUp = rig.measure.headY - rig.measure.hipsY + 0.03;

  const top = useRef();
  const root = useRef();
  const chair = useRef();
  const mug = useRef();
  const label = useRef();
  const proxy = useRef();
  const [bubble, setBubble] = useState(null);
  const bubbleTimer = useRef(0);
  const pose = useMemo(() => { const value = makePose(); setSeated(value, seatY); return value; }, []);
  const target = useMemo(() => makePose(), []);
  const scratch = useMemo(() => makePose(), []);
  const state = useRef({
    mode: 'desk', t: 0, activity: 0, activityT: 0, position: DESK_SIT.clone(), yaw: DESK_YAW, route: null,
    destination: 'desk', walkPhase: 0, walkWeight: 0, speed: 0, lastBed: -20, wave: 0, from: new THREE.Vector3(), hold: 0,
  });

  useEffect(() => () => window.clearTimeout(bubbleTimer.current), []);
  useEffect(() => () => mixer.stopAllAction(), [mixer]);

  const onClick = useCallback(() => {
    const s = state.current;
    s.wave = 2.2;
    const key = s.mode === 'bed' ? 'bed' : s.mode === 'window' ? 'window' : s.mode === 'walk' ? 'walk' : 'desk';
    const lines = LINES[key];
    setBubble(lines[Math.floor(Math.random() * lines.length)]);
    window.clearTimeout(bubbleTimer.current);
    bubbleTimer.current = window.setTimeout(() => setBubble(null), 2600);
  }, []);

  useFrame(({ clock }, rawDelta) => {
    if (!root.current || !top.current) return;
    const delta = Math.min(rawDelta, 0.1);
    const s = state.current;
    const time = clock.elapsedTime;
    const t = target;

    // Where should he be? The screen is left free on the Projects stop; the cat gets a visit while it naps.
    const stop = phaseRef.current;
    let goal = 'desk';
    if (!reducedMotion) {
      if (stop === 'computer') goal = 'window';
      else if (s.mode === 'bed' && s.t < 16 && actors.cat.sleeping) goal = 'bed';
      else if (s.mode === 'walk' && s.destination === 'bed' && actors.cat.sleeping) goal = 'bed';
      else if (actors.cat.sleeping && actors.cat.napLeft > 14 && time - s.lastBed > 30 && stop !== 'notes') goal = 'bed';
    }
    const startWalk = (from, to) => {
      s.mode = 'walk';
      s.route = makeRoute([s.position.clone(), ...SPOKES[from].slice(1), HUB, ...[...SPOKES[to]].reverse()]);
      s.destination = to;
      s.t = 0;
    };

    // QA hook: `window.__tourDebug.humanForce = 'bed' | 'window' | 'drink' | 'mouse' | 'stretch' | 'think'` freezes a pose.
    const force = typeof window !== 'undefined' ? window.__tourDebug?.humanForce : null;
    if (force) {
      const at = ACTIVITIES.findIndex(([name]) => name === force);
      if (force === 'bed') { s.mode = 'bed'; s.position.copy(BED_SIT); s.yaw = 0; goal = 'bed'; s.t = 1; }
      else if (force === 'window') { s.mode = 'window'; s.position.copy(WINDOW_SPOT); s.yaw = WINDOW_YAW; goal = 'window'; }
      else if (at >= 0) { s.mode = 'desk'; s.position.copy(DESK_SIT); s.yaw = DESK_YAW; goal = 'desk'; s.activity = at; s.activityT = ACTIVITIES[at][1] * (window.__tourDebug.humanT ?? 0.5) - delta; }
    }
    s.t += delta;
    const [currentName, currentLength] = reducedMotion ? ['type', 1e9] : ACTIVITIES[s.activity % ACTIVITIES.length];

    // ---- state machine ----
    if (s.mode === 'desk') {
      if (goal !== 'desk') {
        // Never leave with the mug: finish the sip and put it down first.
        const progress = s.activityT / currentLength;
        if (currentName === 'drink' && progress < DRINK.take[0]) { s.activity += 1; s.activityT = 0; }
        else if (currentName === 'drink' && progress < 1) { if (progress > DRINK.lift[1] && progress < DRINK.lower[0]) s.activityT = DRINK.lower[0] * currentLength; }
        else if (s.hold < 0.01) { s.mode = 'rise'; s.t = 0; }
      }
    } else if (s.mode === 'rise') {
      s.position.lerpVectors(DESK_SIT, DESK_STAND, smooth(clamp01((s.t - 0.3) / 0.9)));
      if (s.t > 1.25) startWalk('desk', goal);
    } else if (s.mode === 'walk') {
      const route = s.route;
      const remaining = route.length - route.at;
      // Turn toward the path before striding off; ease in and out of the walk.
      route.curve.getTangentAt(clamp01(route.at / route.length), tmpA);
      const heading = Math.atan2(tmpA.x, tmpA.z);
      let error = (heading - s.yaw) % (Math.PI * 2);
      if (error > Math.PI) error -= Math.PI * 2;
      if (error < -Math.PI) error += Math.PI * 2;
      const facing = clamp01((Math.cos(error) - 0.2) / 0.8);
      const wanted = Math.min(WALK_SPEED * Math.max(0.06, facing), Math.sqrt(2 * ACCEL * Math.max(0, remaining)));
      s.speed = s.speed < wanted ? Math.min(wanted, s.speed + ACCEL * delta) : Math.max(wanted, s.speed - ACCEL * 1.6 * delta);
      route.at = Math.min(route.length, route.at + s.speed * delta);
      route.curve.getPointAt(clamp01(route.at / route.length), s.position);
      s.yaw += THREE.MathUtils.clamp(error, -TURN_RATE * delta, TURN_RATE * delta) * clamp01(0.4 + s.speed * 2);
      s.walkPhase += (s.speed * delta) / stride;
      if (remaining < 0.01) {
        s.speed = 0;
        s.mode = s.destination === 'bed' ? 'sitBed' : s.destination === 'window' ? 'window' : 'sitDesk';
        s.t = 0;
        s.from.copy(s.position);
      } else if (goal !== s.destination && route.at > 0.3) {
        // Change of plan mid-walk: re-route from here through the hub.
        s.route = makeRoute([s.position.clone(), HUB, ...[...SPOKES[goal]].reverse()]);
        s.destination = goal;
      }
    } else if (s.mode === 'sitBed') {
      s.yaw = angleLerp(s.yaw, 0, 1 - Math.pow(0.02, delta));
      s.position.lerpVectors(s.from, BED_SIT, smooth(clamp01((s.t - 0.3) / 1.0)));
      if (s.t > 1.6) { s.mode = 'bed'; s.t = 0; }
    } else if (s.mode === 'bed') {
      if (goal !== 'bed') { s.mode = 'riseBed'; s.t = 0; s.lastBed = time; }
    } else if (s.mode === 'riseBed') {
      s.position.lerpVectors(BED_SIT, BED_APPROACH, smooth(clamp01((s.t - 0.25) / 1.0)));
      if (s.t > 1.3) { s.position.copy(BED_APPROACH); startWalk('bed', goal === 'bed' ? 'desk' : goal); }
    } else if (s.mode === 'window') {
      s.yaw = angleLerp(s.yaw, WINDOW_YAW, 1 - Math.pow(0.05, delta));
      if (goal !== 'window') startWalk('window', goal);
    } else if (s.mode === 'sitDesk') {
      s.yaw = angleLerp(s.yaw, DESK_YAW, 1 - Math.pow(0.02, delta));
      s.position.lerpVectors(s.from, DESK_SIT, smooth(clamp01((s.t - 0.3) / 1.0)));
      if (s.t > 1.5) { s.mode = 'desk'; s.t = 0; s.activity = 0; s.activityT = 0; }
    }
    actors.cat.petting = s.mode === 'bed';

    // ---- target pose (character space: +z forward, +x his left) ----
    const lookAt = (point, maxYaw = 1.1) => {
      roomToLocal(point, s.position, s.yaw, tmpC);
      const dx = tmpC.x;
      const dy = tmpC.y - (pose.pelvis.y + 0.62);
      const dz = tmpC.z;
      t.headYaw = THREE.MathUtils.clamp(Math.atan2(dx, dz) - t.twist, -maxYaw, maxYaw);
      t.headPitch = THREE.MathUtils.clamp(-Math.atan2(dy, Math.hypot(dx, dz)), -0.5, 0.55);
    };
    let activity = 'walk';
    let hold = 0; // 0 = mug on the desk, 1 = mug in his left hand
    if (s.mode === 'desk' || s.mode === 'rise' || s.mode === 'sitDesk') {
      const name = currentName;
      const length = currentLength;
      activity = name;
      if (s.mode === 'desk') {
        s.activityT += delta;
        if (s.activityT > length) { s.activityT = 0; s.activity += 1; }
      }
      const progress = s.activityT / length;
      setSeated(t, seatY);
      // Typing: both hands on the keys, small alternating taps.
      const tap = (offset) => (reducedMotion ? 0 : Math.max(0, Math.sin(time * 9 + offset)) * 0.005);
      t.handL.set(0.13, 0.815 + tap(0), 0.42);
      t.handR.set(-0.13, 0.815 + tap(2.3), 0.42);
      t.palmL.set(0.15, -1, 0); t.palmR.set(-0.15, -1, 0);
      t.wristL = [-0.18, 0, 0.1]; t.wristR = [-0.18, 0, 0.1];
      lookAt(tmpC.set(-2.78, 1.27, -0.35), 0.6);
      actors.human.mouse.lerp(tmpB.set(0, 0), 0.1);
      if (s.mode === 'desk' && name === 'mouse') {
        const mx = Math.sin(time * 0.9) * 0.025 + Math.sin(time * 2.1) * 0.008;
        const mz = Math.cos(time * 0.7) * 0.03;
        actors.human.mouse.set(mx, mz);
        mouseWorld.set(DESK_ORIGIN.x + MOUSE_HOME[0] + mx, DESK_TOP + 0.045, DESK_ORIGIN.z + MOUSE_HOME[2] + mz);
        roomToLocal(mouseWorld, s.position, s.yaw, t.handR);
        t.handR.z -= 0.05;
        t.palmR.set(0.05, -1, 0);
        t.wristR = [-0.1, 0, 0];
        t.handL.set(0.16, 0.81, 0.36);
        t.twist = -0.08;
        t.lean = 0.14;
      } else if (s.mode === 'desk' && name === 'drink') {
        // Reach → take the handle → lift to the lips → sip → lower → set it back down → hand returns.
        const handle = roomToLocal(tmpA.copy(mugDesk).add(tmpD.set(0, 0, MUG_HANDLE)), s.position, s.yaw, tmpA);
        handle.z -= rig.measure.hand * 0.9; // wrist sits behind the grip
        handle.y -= 0.01;
        const rest = tmpB.copy(t.handL);
        const mouth = tmpC.set(0.075, seatY + mouthUp - 0.09, 0.15);
        const reach = phase(progress, DRINK.reach);
        const lift = phase(progress, DRINK.lift);
        const lower = phase(progress, DRINK.lower);
        const back = phase(progress, DRINK.back);
        hold = phase(progress, DRINK.take) * (1 - phase(progress, DRINK.release));
        if (progress < DRINK.lift[0]) t.handL.lerpVectors(rest, handle, reach);
        else if (progress < DRINK.lower[0]) t.handL.lerpVectors(handle, mouth, lift);
        else if (progress < DRINK.back[0]) t.handL.lerpVectors(mouth, handle, lower);
        else t.handL.lerpVectors(handle, rest, back);
        const sip = lift * (1 - lower);
        t.palmL.set(-1, 0, 0);
        t.poleArmL.set(1, -0.7, -0.2);
        t.wristL = [0, 0, 0];
        t.twist = 0.12 * reach * (1 - back);
        t.lean = THREE.MathUtils.lerp(0.1, 0.02, sip);
        t.headPitch = THREE.MathUtils.lerp(t.headPitch, 0.12, sip);
        t.headYaw *= 1 - sip * 0.85;
      } else if (s.mode === 'desk' && name === 'stretch') {
        const up = Math.sin(clamp01(progress) * Math.PI);
        const reachY = seatY + 1.02;
        t.handL.lerp(tmpA.set(0.13, reachY, 0.0), up);
        t.handR.lerp(tmpA.set(-0.13, reachY, 0.0), up);
        t.palmL.lerp(tmpA.set(0, 0, 1), up); t.palmR.lerp(tmpA.set(0, 0, 1), up);
        t.poleArmL.lerp(tmpA.set(1, 0, 0), up); t.poleArmR.lerp(tmpA.set(-1, 0, 0), up);
        t.lean = THREE.MathUtils.lerp(0.12, -0.16, up);
        t.headPitch = -0.3 * up;
      } else if (s.mode === 'desk' && name === 'think') {
        // Chin on the right hand, reading the screen.
        const k = Math.sin(clamp01(progress) * Math.PI);
        t.handR.lerp(tmpA.set(-0.03, seatY + mouthUp - 0.12, 0.17), Math.min(1, k * 1.6));
        t.palmR.lerp(tmpA.set(0, 0.3, 1), k);
        t.lean = 0.2;
        t.headRoll = 0.07 * k;
      }
      if (s.mode === 'rise' || s.mode === 'sitDesk') {
        const k = s.mode === 'rise' ? smooth(clamp01((s.t - 0.2) / 0.9)) : 1 - smooth(clamp01((s.t - 0.3) / 0.95));
        setStanding(scratch, hipsY);
        lerpPose(t, scratch, k);
        t.lean += Math.sin(k * Math.PI) * 0.4; // lean forward to get up, like people do
      }
    } else if (s.mode === 'walk') {
      setStanding(t, hipsY);
      t.headPitch = 0.08;
    } else if (s.mode === 'window') {
      // Standing at the window, hands in the hoodie pocket, glancing outside.
      setStanding(t, hipsY);
      t.handL.set(0.07, hipsY + 0.04, 0.15);
      t.handR.set(-0.07, hipsY + 0.04, 0.15);
      t.palmL.set(0, 0, -1); t.palmR.set(0, 0, -1);
      t.poleArmL.set(1, -0.6, -0.6); t.poleArmR.set(-1, -0.6, -0.6);
      t.wristL = [0.2, 0, 0]; t.wristR = [0.2, 0, 0];
      t.headYaw = -0.35 + Math.sin(time * 0.25) * 0.28;
      t.headPitch = -0.04 + Math.sin(time * 0.17) * 0.04;
      t.lean = 0.0;
    } else {
      // On the bed: sitting on the edge of the mattress, petting the cat on his left.
      const k = s.mode === 'sitBed' ? smooth(clamp01((s.t - 0.4) / 1.0)) : s.mode === 'riseBed' ? 1 - smooth(clamp01((s.t - 0.1) / 1.0)) : 1;
      setStanding(t, hipsY);
      setSeated(scratch, 0.69);
      scratch.lean = -0.02;
      scratch.footL.set(0.16, 0.05, 0.38); scratch.footR.set(-0.15, 0.05, 0.4);
      scratch.handR.set(-0.19, 0.72, 0.24);
      scratch.handL.set(0.21, 0.72, 0.22);
      scratch.wristL = [0, 0, 0]; scratch.wristR = [0, 0, 0];
      if (s.mode === 'bed') {
        roomToLocal(actors.cat.position.lengthSq() > 0 ? actors.cat.position : CAT_SPOT, s.position, s.yaw, tmpA);
        // Long, slow strokes along the cat's back.
        const stroke = reducedMotion ? 0 : Math.sin(time * 1.5);
        const ramp = smooth(clamp01((s.t - 0.2) / 0.8));
        tmpB.set(tmpA.x - 0.02 + stroke * 0.07, tmpA.y + 0.15 - Math.abs(stroke) * 0.015, tmpA.z + 0.04);
        scratch.handL.lerp(tmpB, ramp);
        scratch.palmL.set(0, -1, 0);
        scratch.twist = 0.45 * ramp;
        scratch.lean = 0.1 * ramp;
        scratch.poleArmL.set(1, -0.6, 0);
        tmpB.copy(actors.cat.position.lengthSq() > 0 ? actors.cat.position : CAT_SPOT).setY(CAT_SPOT.y + 0.12);
        lookAt(tmpB);
        scratch.headYaw = t.headYaw;
        scratch.headPitch = t.headPitch;
      }
      lerpPose(t, scratch, k);
      t.lean += Math.sin(k * Math.PI) * 0.3;
    }

    // Wave when clicked (right hand), on top of whatever he is doing, unless that hand is busy with the mouse.
    if (s.wave > 0) {
      s.wave = Math.max(0, s.wave - delta);
      const w = Math.min(1, s.wave * 2, (2.2 - s.wave) * 3);
      t.handR.lerp(tmpA.set(-0.3 + Math.sin(time * 9) * 0.05, t.pelvis.y + 0.66, 0.16), w);
      t.palmR.lerp(tmpA.set(0, 0, 1), w);
      t.poleArmR.lerp(tmpA.set(-1, -0.4, 0), w);
    }

    // Breathing.
    if (!reducedMotion) {
      t.lean += Math.sin(time * 1.5) * 0.01;
      t.pelvis.y += Math.sin(time * 1.5) * 0.0015;
    }

    const walking = s.mode === 'walk';
    // Softer pose blending (≈0.2 s) everywhere; a little quicker while walking so the upper body keeps up.
    lerpPose(pose, t, 1 - Math.pow(walking ? 0.002 : 0.006, delta));
    // The walk clip's weight follows the actual speed, so steps fade in and out instead of popping.
    const walkTarget = walking ? clamp01(s.speed / 0.3) : 0;
    s.walkWeight += (walkTarget - s.walkWeight) * (1 - Math.pow(0.004, delta));
    s.hold = hold;

    // ---- apply ----
    root.current.position.copy(s.position);
    root.current.rotation.y = s.yaw;
    root.current.updateWorldMatrix(true, false);
    if (walk && s.walkWeight > 0.01) {
      rig.reset();
      walk.time = (s.walkPhase % 1) * walk.getClip().duration;
      mixer.update(0);
      const hips = rig.bones.Hips;
      hips.position.x = hipsRest.x;
      hips.position.z = hipsRest.z; // keep the clip in place; the state machine moves the body
      rig.capture(walkBuffer);
    }
    rig.reset();
    rig.apply(pose);
    if (s.walkWeight > 0.01) rig.blendTo(walkBuffer, s.walkWeight);
    model.updateWorldMatrix(false, true);

    // The one mug: on the desk, in his hand, or blended between the two while he takes or releases it.
    actors.human.mugInHand = s.hold > 0.001;
    if (mug.current) {
      mug.current.position.copy(mugDesk);
      mug.current.quaternion.copy(mugDeskQuat);
      if (s.hold > 0.001) {
        const grip = rig.gripWorld('Left', tmpA);
        const palm = rig.palmWorld('Left', tmpB);
        top.current.worldToLocal(grip);
        // Palm faces the cup; the handle points back at the hand.
        tmpC.copy(grip).addScaledVector(palm.setY(palm.y * 0.3).normalize(), MUG_HANDLE);
        tmpD.subVectors(grip, tmpC).setY(0).normalize();
        mugHandQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-tmpD.z, tmpD.x));
        // Tip it toward the lips while sipping (about the handle axis).
        const sipping = clamp01((pose.handL.y - (seatY + 0.45)) / 0.2);
        tiltQuat.setFromAxisAngle(tmpD, -0.55 * sipping);
        mugHandQuat.premultiply(tiltQuat);
        mug.current.position.lerp(tmpC.setY(tmpC.y - 0.01), s.hold);
        mug.current.quaternion.slerp(mugHandQuat, s.hold);
      }
    }

    // Head (room space) for the label and the speech bubble.
    rig.boneWorld('Head', tmpA);
    top.current.worldToLocal(tmpA);
    actors.human.head.copy(tmpA);
    if (label.current) label.current.position.copy(tmpA).add(tmpB.set(0, 0.42, 0));
    if (proxy.current) proxy.current.position.set(0, pose.pelvis.y + 0.05, pose.pelvis.y < 0.8 ? 0.12 : 0);
    actors.human.atDesk = s.mode === 'desk';
    actors.human.typing = s.mode === 'desk' && activity === 'type';

    // Chair rolls back when he stands up, back in when he sits.
    if (chair.current) {
      const out = s.mode === 'desk' ? 0 : s.mode === 'rise' ? smooth(clamp01(s.t / 0.9)) : s.mode === 'sitDesk' ? 1 - smooth(clamp01((s.t - 0.25) / 1)) : 1;
      chair.current.position.set(DESK_SIT.x + 0.06 + out * 0.32, 0, DESK_SIT.z - out * 0.42);
      chair.current.rotation.y = out * 0.6;
    }
    if (typeof window !== 'undefined' && window.__tourDebug) {
      window.__tourDebug.human = { mode: s.mode, activity, x: +s.position.x.toFixed(2), z: +s.position.z.toFixed(2), hold: +s.hold.toFixed(2), speed: +s.speed.toFixed(2) };
    }
  });

  return (
    <group ref={top}>
      <group ref={chair} position={[DESK_SIT.x + 0.06, 0, DESK_SIT.z]}>
        <Chair position={[0, 0, 0]} />
      </group>
      <group ref={root} position={DESK_SIT.toArray()} rotation={[0, DESK_YAW, 0]}>
        <primitive object={model} />
        <BlobShadow size={0.75} />
        <Interactive label="Say hi" onSelect={onClick} labelOffset={[0, 1.0, 0]}>
          {/* Invisible, simple hit volume: much cheaper to raycast than the skinned mesh */}
          <mesh ref={proxy} position={[0, 0.9, 0]}>
            <capsuleGeometry args={[0.24, 0.7, 4, 8]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
          </mesh>
        </Interactive>
      </group>
      <group ref={label}>
        {bubble && (
          <Html center zIndexRange={[30, 0]} wrapperClass="box-tour-html">
            <span className="box-tour-cat-bubble" role="status">{bubble}</span>
          </Html>
        )}
      </group>
      <group ref={mug} position={mugDesk.toArray()}>
        <Mug position={[0, 0, 0]} color="#e8e2d8" rotation={0} />
      </group>
    </group>
  );
}
