import { ComponentPropsWithoutRef } from "react";

export function GlassPanel({ children, className = "", ...props }: ComponentPropsWithoutRef<"div">) {
  return <div className={`glass-panel ${className}`} {...props}>{children}</div>;
}

export function GlassFilter() {
  return <svg width="0" height="0" className="glass-filter" aria-hidden="true">
    <defs>
      <filter id="glass-edge">
        <feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" result="surface" />
        <feDisplacementMap in="SourceGraphic" in2="surface" scale="5" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  </svg>;
}
