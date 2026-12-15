"use client";

import { useEffect, useRef } from "react";

export function HeroNetwork() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const element: HTMLDivElement = host.current;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let dispose: (() => void) | undefined;
    let generation = 0;

    async function initialize() {
      const current = ++generation;
      dispose?.();
      dispose = undefined;
      if (motion.matches || !window.WebGL2RenderingContext) return;
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("webgl2", { alpha: true, antialias: false });
      if (!context) return;
      try {
        const T = await import("three");
        if (current !== generation) {
          context.getExtension("WEBGL_lose_context")?.loseContext();
          return;
        }
        const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        const scene = new T.Scene();
        const camera = new T.PerspectiveCamera(43, 1, .1, 90);
        camera.position.z = 21;
        const group = new T.Group();
        scene.add(group);
        const points = Array.from({ length: 92 }, (_, i) => {
          const y = 1 - 2 * i / 91;
          const radius = Math.sqrt(1 - y * y);
          const angle = i * 2.39996;
          const ripple = 1 + Math.sin(i * 3.86) * .11;
          return new T.Vector3(Math.cos(angle) * radius * 6.4 * ripple,
            y * 5.4 * ripple, Math.sin(angle) * radius * 5 * ripple);
        });
        const edges = points.flatMap((p, i) => points.slice(i + 1)
          .filter(q => p.distanceTo(q) < 2.2).flatMap(q => [p, q]));
        const pointGeometry = new T.BufferGeometry().setFromPoints(points);
        const edgeGeometry = new T.BufferGeometry().setFromPoints(edges);
        const pointMaterial = new T.PointsMaterial({ size: .095, color: 0xc6ff9a, transparent: true, opacity: .88 });
        const edgeMaterial = new T.LineBasicMaterial({ color: 0x92d984, transparent: true, opacity: .34 });
        group.add(new T.Points(pointGeometry, pointMaterial), new T.LineSegments(edgeGeometry, edgeMaterial));
        group.rotation.z = -.2;
        let visible = true;
        let frame = 0;
        let last = 0;
        const update = (time: number) => {
          frame = 0;
          if (!visible || document.hidden) return;
          frame = requestAnimationFrame(update);
          if (time - last < 32) return;
          group.rotation.y += last ? Math.min(time - last, 100) * .00016 : 0;
          last = time;
          renderer.render(scene, camera);
        };
        const resume = () => {
          if (!frame && visible && !document.hidden) frame = requestAnimationFrame(update);
        };
        const resize = new ResizeObserver(() => {
          const width = element.clientWidth;
          const height = element.clientHeight;
          if (!width || !height) return;
          camera.aspect = width / height;
          camera.position.z = camera.aspect < 1 ? 25 : 21;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height);
          renderer.render(scene, camera);
        });
        const intersection = new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          resume();
        });
        resize.observe(element);
        intersection.observe(element);
        document.addEventListener("visibilitychange", resume);
        element.append(canvas);
        const lost = (event: Event) => { event.preventDefault(); dispose?.(); };
        canvas.addEventListener("webglcontextlost", lost);
        dispose = () => {
          cancelAnimationFrame(frame);
          intersection.disconnect();
          resize.disconnect();
          document.removeEventListener("visibilitychange", resume);
          canvas.removeEventListener("webglcontextlost", lost);
          canvas.remove();
          pointGeometry.dispose();
          edgeGeometry.dispose();
          pointMaterial.dispose();
          edgeMaterial.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
        };
        resume();
      } catch {
        context.getExtension("WEBGL_lose_context")?.loseContext();
      }
    }
    void initialize();
    motion.addEventListener("change", initialize);
    return () => {
      generation++;
      motion.removeEventListener("change", initialize);
      dispose?.();
    };
  }, []);

  return <div className="hero-network" ref={host} aria-hidden="true" />;
}
