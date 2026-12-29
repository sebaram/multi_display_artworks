import { useEffect, useRef, type ReactNode } from "react";

/** A group of less-used actions behind one tile. Closes after a choice, on Escape and on a press elsewhere. */
export function Menu({ icon, label, children }: { icon: string; label: string; children: ReactNode }) {
  const root = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const menu = root.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(event.target as Node)) return;
      menu.open = false;
    };
    // Capture: the 3D scene and joystick may stop these events before they bubble.
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
    };
  }, []);
  return (
    <details className="room-menu" ref={root}>
      <summary className="tile" data-icon={icon}>{label}</summary>
      <div className="room-menu-items" onClick={() => { if (root.current) root.current.open = false; }}>
        {children}
      </div>
    </details>
  );
}
