"use client";

import { visibleFrames } from "../../obsidian-v2/shared/visible-frames";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { CoreMode } from "./GraphCore";
import type { GalaxyVariant } from "@/lib/galaxyVariants";

/**
 * Home hero: Jarvis-vibe Obsidian sphere of bouncing red/grey/dark-grey dots
 * (subset swapped to soft neon blue — same count/motion/size).
 * Always alive; white/red energy pulse on listen + West respond. Never a box plate.
 */
export default function GalaxyCore({
  mode = "idle",
  paused = false,
  variant = "tight",
  getLevel,
  threat = "green",
}: {
  mode?: CoreMode;
  paused?: boolean;
  variant?: GalaxyVariant;
  getLevel?: () => number | null;
  threat?: "green" | "amber" | "red";
}) {
  const mount = useRef<HTMLDivElement>(null);
  const feel = useRef({ mode, paused, getLevel, threat });
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    feel.current = { mode, paused, getLevel, threat };
  }, [mode, paused, getLevel, threat]);

  useEffect(() => {
    const element = mount.current;
    if (!element) return;
    setUnavailable(false);
    let renderer: THREE.WebGLRenderer;
    try {
      // Opaque black clear — iOS WKWebView paints a WHITE plate when alpha clear fails.
      renderer = new THREE.WebGLRenderer({
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
      });
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 1);
    renderer.domElement.style.background = "#000";
    renderer.domElement.style.backgroundColor = "#000";
    renderer.domElement.style.display = "block";
    element.style.background = "#000";
    element.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    // Pull back enough that the full sphere fits — too-close FOV clips into a BOX silhouette.
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 60);
    camera.position.z = 7.6;

    const orb = new THREE.Group();
    scene.add(orb);

    let seed = 2718;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const normal = () =>
      Math.sqrt(-2 * Math.log(Math.max(random(), 0.00001))) * Math.cos(random() * Math.PI * 2);

    const phone = innerWidth < 700;
    // Sparse living sphere — round rim, breathing space between dots.
    const shellCount = phone ? 1500 : 2300;
    const volumeCount = phone ? 800 : 1300;
    const hubCount = phone ? 36 : 60;
    const dustCount = phone ? 350 : 600;
    const count = shellCount + volumeCount + hubCount + dustCount;
    const R = variant === "open" ? 2.85 : variant === "woven" ? 2.5 : 2.7;

    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    const layers = new Float32Array(count); // 0 shell, 1 volume, 2 dust, 3 hub
    // 0 red, 1 light grey, 2 dark grey, 3 soft neon blue (subset only — no extra dots)
    const tones = new Float32Array(count);

    // sqrt bias spreads mass outward (less packed core) while keeping a round silhouette.
    const placeBall = (radius: number, jitter = 0, power = 0.55) => {
      const u = random();
      const v = random();
      const w = random();
      const r = radius * Math.pow(u, power);
      const theta = 2 * Math.PI * v;
      const phi = Math.acos(2 * w - 1);
      return [
        r * Math.sin(phi) * Math.cos(theta) + normal() * jitter,
        r * Math.sin(phi) * Math.sin(theta) + normal() * jitter,
        r * Math.cos(phi) + normal() * jitter,
      ] as const;
    };

    let i = 0;
    const golden = Math.PI * (3 - Math.sqrt(5));
    // Soft shell rim — keeps the round silhouette readable
    for (let n = 0; n < shellCount; n++, i++) {
      const t = n / Math.max(shellCount - 1, 1);
      const y = 1 - t * 2;
      const rad = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * n;
      const rr = R * (0.88 + random() * 0.14);
      positions[i * 3] = Math.cos(theta) * rad * rr + normal() * 0.02;
      positions[i * 3 + 1] = y * rr + normal() * 0.02;
      positions[i * 3 + 2] = Math.sin(theta) * rad * rr + normal() * 0.02;
      seeds[i] = random();
      sizes[i] = 1.0 + Math.pow(random(), 1.6) * 2.0;
      layers[i] = 0;
      // Same draw: mostly grey, some red; ~14% of former greys → soft neon blue
      tones[i] = random() > 0.82 ? 0 : random() > 0.86 ? 3 : random() > 0.35 ? 1 : 2;
    }
    // Sparse volume fill — spread across the ball
    for (let n = 0; n < volumeCount; n++, i++) {
      const [x, y, z] = placeBall(R * 0.95, 0.045, 0.5);
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      seeds[i] = random();
      sizes[i] = 0.9 + Math.pow(random(), 1.8) * 2.2;
      layers[i] = 1;
      // Grey-heavy; sparse crimson; subset blue (no added dots)
      tones[i] = random() > 0.88 ? 0 : random() > 0.84 ? 3 : random() > 0.4 ? 1 : 2;
    }
    // Larger hub nodes
    for (let n = 0; n < hubCount; n++, i++) {
      const [x, y, z] = placeBall(R * 0.7, 0.02);
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      seeds[i] = random();
      sizes[i] = 3.8 + random() * 5.5;
      layers[i] = 3;
      tones[i] = random() > 0.9 ? 3 : random() > 0.55 ? 0 : 1;
    }
    // Outer dust — soft fade of the sphere edge
    for (let n = 0; n < dustCount; n++, i++) {
      const [x, y, z] = placeBall(R * 1.02, 0.05);
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      seeds[i] = random();
      sizes[i] = 0.55 + Math.pow(random(), 2.2) * 1.4;
      layers[i] = 2;
      tones[i] = random() > 0.88 ? 3 : random() > 0.25 ? 2 : 1;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
    geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute("aLayer", new THREE.BufferAttribute(layers, 1));
    geometry.setAttribute("aTone", new THREE.BufferAttribute(tones, 1));

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uVoice: { value: 0 },
        uListen: { value: 0 },
        uPulse: { value: 0 }, // 0 idle → 1 listen/respond white+red swell
        uRespond: { value: 0 }, // stronger while West is answering
        uRatio: { value: renderer.getPixelRatio() },
        uThreat: { value: 0 },
      },
      vertexShader: `
        attribute float aSeed; attribute float aSize; attribute float aLayer; attribute float aTone;
        uniform float uTime; uniform float uEnergy; uniform float uVoice;
        uniform float uListen; uniform float uPulse; uniform float uRespond;
        uniform float uRatio; uniform float uThreat;
        varying float vAlpha; varying float vTone; varying float vLayer; varying float vPulse;
        void main() {
          float r = length(position);
          vec3 p = position;
          // 24/7 live dots — never idle-dead; talk/respond only amps harder.
          float liveAmp = 0.07 + uEnergy * 0.09 + uVoice * 0.12 + uRespond * 0.09;
          float bounce = sin(uTime * (2.6 + aSeed * 3.8) + aSeed * 40.0) * liveAmp;
          bounce += sin(uTime * (5.4 + aSeed * 2.3) + aSeed * 17.0) * liveAmp * 0.6;
          bounce += sin(uTime * (1.5 + aSeed * 1.2) + aSeed * 9.0) * liveAmp * 0.45;
          // Lateral drift + micro jitter (organic, continuous)
          float drift = sin(uTime * (1.8 + aSeed * 2.4) + aSeed * 21.0) * (0.035 + uRespond * 0.04);
          float jitter = sin(uTime * (9.0 + aSeed * 7.0) + aSeed * 50.0) * (0.012 + uVoice * 0.02);
          vec3 radial = normalize(p + 0.0001);
          vec3 tangent = normalize(cross(radial, vec3(0.0, 1.0, 0.15 + aSeed)));
          p += radial * (bounce + jitter) + tangent * drift;
          float breath = 1.0 + 0.06 * sin(uTime * 1.35 + aSeed * 11.0) + uPulse * 0.055 * sin(uTime * 3.4);
          p *= breath * (1.0 + uVoice * 0.09 * (1.0 - smoothstep(0.0, 2.5, r))) * (1.0 + uRespond * 0.07);
          float swirl = uTime * (0.28 + aSeed * 0.07 + uRespond * 0.12) + aSeed * 6.283;
          float ca = cos(swirl * 0.36), sa = sin(swirl * 0.36);
          p.xz = mat2(ca, -sa, sa, ca) * p.xz;
          vAlpha = (0.58 + aSeed * 0.42);
          vAlpha *= 0.88 + 0.18 * sin(uTime * 0.9 + aSeed * 36.0);
          vAlpha *= 1.05 + uEnergy * 0.55 + uPulse * 0.35;
          vAlpha *= mix(1.0, 1.15, uThreat);
          if (aLayer < 0.5) vAlpha *= 0.9;
          else if (aLayer > 2.5) vAlpha *= 1.25; // hubs
          else if (aLayer > 1.5) vAlpha *= 0.38 + 0.25 * aSeed; // dust
          else vAlpha *= 1.0;
          // Soft radial falloff — round mass, not a hard plate edge
          vAlpha *= 1.0 - smoothstep(2.1, 2.7, r);
          vTone = aTone;
          vLayer = aLayer;
          vPulse = uPulse;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(aSize * uRatio * (12.5 / -mv.z) * (1.0 + uEnergy * 0.3 + uPulse * 0.2), 1.4, 78.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vAlpha; varying float vTone; varying float vLayer; varying float vPulse;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0) discard;
          float core = exp(-d * d * 13.0);
          float halo = exp(-d * d * 3.8) * 0.24;
          float a = (core + halo) * vAlpha;
          a *= 1.0 - smoothstep(0.68, 1.0, d);
          // Base: crimson / grey / dark grey / soft neon blue — never a white fill.
          vec3 red = vec3(0.78, 0.14, 0.20);
          vec3 grey = vec3(0.52, 0.54, 0.58);
          vec3 dark = vec3(0.20, 0.21, 0.24);
          vec3 neon = vec3(0.42, 0.78, 1.0);
          vec3 tint = vTone < 0.5 ? red : (vTone < 1.5 ? grey : (vTone < 2.5 ? dark : neon));
          // Talk/respond pulse: each dot goes white OR red (energy), never a white plate.
          vec3 hotWhite = vec3(0.92, 0.93, 0.96);
          vec3 hotRed = vec3(1.0, 0.26, 0.30);
          float which = fract(vTone * 0.37 + vLayer * 0.19 + core * 0.11);
          vec3 hot = which > 0.45 ? hotRed : hotWhite;
          float pulseMix = vPulse * (0.25 + 0.55 * core);
          tint = mix(tint, hot, pulseMix);
          float depth = vLayer > 2.5 ? 1.1 : (vLayer > 1.5 ? 0.48 : 0.92);
          gl_FragColor = vec4(tint * (0.42 + 0.58 * core) * depth, a * 0.88 * depth);
        }`,
    });
    orb.add(new THREE.Points(geometry, material));

    // Very light hairline web — silhouette depth, not a filled disk.
    const linkCount = phone ? 280 : 480;
    const linkPos = new Float32Array(linkCount * 6);
    let made = 0;
    for (let tries = 0; tries < linkCount * 12 && made < linkCount; tries++) {
      const a = Math.floor(random() * volumeCount) + shellCount;
      const b = Math.floor(random() * volumeCount) + shellCount;
      if (a === b) continue;
      const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
      const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
      const dx = ax - bx, dy = ay - by, dz = az - bz;
      if (dx * dx + dy * dy + dz * dz > 0.55) continue;
      const o = made * 6;
      linkPos[o] = ax;
      linkPos[o + 1] = ay;
      linkPos[o + 2] = az;
      linkPos[o + 3] = bx;
      linkPos[o + 4] = by;
      linkPos[o + 5] = bz;
      made++;
    }
    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute("position", new THREE.BufferAttribute(linkPos.subarray(0, made * 6), 3));
    const linkMat = new THREE.LineBasicMaterial({
      color: 0x4a5058,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    orb.add(new THREE.LineSegments(linkGeo, linkMat));

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let dirty = true;
    let drew = false;
    let lastMode = "";
    const resize = () => {
      dirty = true;
      const w = element.clientWidth;
      const h = element.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Fill the circular shell — close enough to feel large, far enough to stay round.
      const phoneView = w < 700;
      camera.fov = phoneView ? 44 : 40;
      camera.position.z = phoneView ? 6.55 : 7.6;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    const frames = visibleFrames(element);
    let frame = 0;
    let time = 0;
    let voice = 0;
    let pulse = 0;
    let respond = 0;
    let previous = performance.now();
    let lastDraw = 0;
    const animate = (now: number) => {
      frame = frames.request(animate);
      const dt = Math.min((now - previous) / 1000, 0.05);
      previous = now;
      // Keep ticking while Home orb is mounted — only skip when tab hidden / zero size.
      if (document.hidden || !element.getClientRects().length) return;
      if (now - lastDraw < 16) return; // ~60fps continuous
      lastDraw = now;
      const { mode: current, paused: isPaused, threat: threatLevel } = feel.current;
      // Prefer-reduced-motion softens amplitude only — never freezes the living orb.
      const soft = reduced.matches ? 0.55 : 1;
      if (isPaused && drew && !dirty && lastMode === current) return;
      dirty = false;
      drew = true;
      lastMode = current;
      const threatBoost = threatLevel === "red" ? 1.35 : threatLevel === "amber" ? 1.12 : 1;
      material.uniforms.uThreat.value = threatLevel === "red" ? 1 : threatLevel === "amber" ? 0.4 : 0;
      // listening = he talks; working/speaking = West responding (chat or voice).
      const listening = current === "listening";
      const responding = current === "working" || current === "speaking";
      const live = listening || responding;
      // Idle still advances time — 24/7 motion while Home is open.
      const pace = responding
        ? current === "speaking"
          ? 2.5
          : 2.7
        : listening
          ? 2.0
          : 1.55;
      if (!isPaused) time += dt * pace * threatBoost;
      const heard =
        !isPaused && live
          ? Math.min(
              1,
              Math.max(
                0,
                feel.current.getLevel?.() ??
                  (current === "speaking"
                    ? 0.55 + Math.sin(time * 6.8) * 0.3
                    : current === "working"
                      ? 0.42 + Math.sin(time * 5.1) * 0.22
                      : 0.32 + Math.sin(time * 4.2) * 0.18)
              )
            )
          : 0;
      voice += (heard - voice) * (heard > voice ? 0.58 : 0.14);
      const energyTarget = responding
        ? 0.62 + voice * 0.32
        : listening
          ? 0.4 + voice * 0.22
          : threatLevel === "red"
            ? 0.28
            : 0.26;
      material.uniforms.uEnergy.value +=
        (energyTarget - material.uniforms.uEnergy.value) * (live ? 0.18 : 0.07);
      material.uniforms.uVoice.value = voice;
      material.uniforms.uListen.value +=
        ((listening ? 1 : responding ? 0.55 : 0) - material.uniforms.uListen.value) * 0.1;
      // Soft Jarvis pulse: listen mid; respond stronger — organic swell, not a flash.
      const pulseWave = 0.55 + 0.45 * Math.sin(time * (responding ? 3.4 : 2.6));
      const pulseTarget = responding ? 0.55 + voice * 0.4 * pulseWave : listening ? 0.32 + voice * 0.35 * pulseWave : 0;
      pulse += (pulseTarget - pulse) * (pulseTarget > pulse ? 0.22 : 0.1);
      respond += ((responding ? 1 : 0) - respond) * 0.12;
      material.uniforms.uPulse.value = pulse;
      material.uniforms.uRespond.value = respond;
      material.uniforms.uTime.value = time;

      // Whole-orb motion must read on iPhone idle — not a frozen badge.
      const bounce = responding
        ? Math.sin(time * 2.9) * 0.16 + Math.sin(time * 5.8 + 0.7) * 0.08 + Math.sin(time * 1.3) * 0.05
        : listening
          ? Math.sin(time * 2.4) * 0.11 + Math.sin(time * 4.8 + 0.5) * 0.055
          : Math.sin(time * 1.55) * 0.09 + Math.sin(time * 0.85 + 1.2) * 0.045 + Math.sin(time * 3.1) * 0.025;
      if (responding && current === "working") {
        const slice = Math.floor(time * 0.72) % 3;
        const phase = (time * 0.72) % 1;
        const ease = phase < 0.12 ? 0 : phase > 0.88 ? 1 : (phase - 0.12) / 0.76;
        const twist = ease * ease * (3 - 2 * ease) * (Math.PI / 2);
        orb.rotation.y = time * 0.32 + (slice === 0 ? twist : 0) + bounce * 0.5;
        orb.rotation.x = 0.2 + (slice === 1 ? twist * 0.55 : Math.sin(time * 0.24) * 0.14) + bounce;
        orb.rotation.z = slice === 2 ? twist * 0.4 : Math.sin(time * 0.18) * 0.1 + bounce * 0.4;
      } else {
        orb.rotation.y = time * (live ? 0.48 : 0.38) * threatBoost + bounce * 0.55;
        orb.rotation.x = 0.22 + Math.sin(time * 0.26) * 0.14 + bounce * 0.65;
        orb.rotation.z = Math.sin(time * 0.18) * 0.11 + bounce * 0.4;
      }
      orb.position.y = bounce * (responding ? 0.26 : listening ? 0.16 : 0.14);
      orb.scale.setScalar(
        1 + bounce * (responding ? 0.07 : 0.05) + material.uniforms.uEnergy.value * 0.045 + pulse * 0.03
      );

      renderer.render(scene, camera);
    };
    frame = frames.request(animate);
    const lost = (event: Event) => {
      event.preventDefault();
      setUnavailable(true);
    };
    renderer.domElement.addEventListener("webglcontextlost", lost);
    return () => {
      frames.dispose();
      observer.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      geometry.dispose();
      material.dispose();
      linkGeo.dispose();
      linkMat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [variant]);

  return (
    <div className="galaxy-core" data-variant={variant} data-orb="dot-sphere" aria-hidden={!unavailable}>
      <div ref={mount} className="galaxy-canvas" />
      {unavailable && (
        <div className="galaxy-fallback">
          <span />
          Orb unavailable. Controls still work.
        </div>
      )}
    </div>
  );
}
