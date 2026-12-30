import { useEffect, useRef, useState } from "react";

// Native lazy loading can fetch the entire grid over slow connections.
const listeners = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;

export function useNearViewport<T extends HTMLElement>(eager = false) {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(
    eager || typeof IntersectionObserver === "undefined"
  );
  useEffect(() => {
    const element = ref.current;
    if (!element || visible) return;
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) listeners.get(entry.target)?.();
      },
      { rootMargin: "160px" }
    );
    listeners.set(element, () => setVisible(true));
    observer.observe(element);
    return () => {
      listeners.delete(element);
      observer?.unobserve(element);
    };
  }, [visible]);
  return { ref, visible };
}
