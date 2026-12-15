"use client";

import { ReactNode, useEffect } from "react";
import { motion, useReducedMotion } from "framer-motion";

export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return <motion.div className={className}
    initial={false}
    whileInView={reduced ? undefined : { y: [14, 0], opacity: [.72, 1] }}
    viewport={{ once: true, amount: .24 }} transition={{ duration: .55 }}>
    {children}
  </motion.div>;
}

export function LandingMotion() {
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    let cleanup: (() => void) | undefined;
    let generation = 0;
    async function setup() {
      const current = ++generation;
      cleanup?.();
      cleanup = undefined;
      if (query.matches) return;
      const [{ default: Lenis }, { gsap }, { ScrollTrigger }] = await Promise.all([
        import("lenis"), import("gsap"), import("gsap/ScrollTrigger"),
      ]);
      if (current !== generation) return;
      gsap.registerPlugin(ScrollTrigger);
      const lenis = new Lenis();
      lenis.on("scroll", ScrollTrigger.update);
      const tick = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(tick);
      const media = gsap.matchMedia();
      media.add("(min-width: 900px)", () => {
        const target = document.querySelector(".showcase-preview");
        if (!target) return;
        gsap.fromTo(target, { y: 22, rotate: -2, scale: .96 },
          { y: -14, rotate: 0, scale: 1, ease: "none",
            scrollTrigger: { trigger: ".showcase", start: "top 80%", end: "bottom 40%", scrub: .65 } });
      });
      cleanup = () => {
        media.revert();
        gsap.ticker.remove(tick);
        lenis.destroy();
      };
    }
    const start = () => { void setup().catch(() => {}); };
    start();
    query.addEventListener("change", start);
    return () => { generation++; query.removeEventListener("change", start); cleanup?.(); };
  }, []);
  return null;
}
