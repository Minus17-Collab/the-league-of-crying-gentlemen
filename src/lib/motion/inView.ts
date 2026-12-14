/**
 * FX1/FX2 shared building block: call `onEnter` the first time `el`
 * scrolls `threshold` of the way into view, then disconnect. `onArm`
 * fires immediately — but only when the element is currently off
 * screen, so CSS can put it in a "before" state without anyone seeing
 * the final state flip back. With reduced motion on, or without
 * IntersectionObserver, nothing happens at all (returns a no-op
 * cleanup), so the server-rendered final state is what users get.
 */
export function observeInViewOnce(
  el: Element,
  {
    onArm,
    onEnter,
    threshold = 0.35,
  }: { onArm?: () => void; onEnter: () => void; threshold?: number },
): () => void {
  if (
    typeof window === "undefined" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    typeof IntersectionObserver === "undefined"
  ) {
    return () => {};
  }
  const rect = el.getBoundingClientRect();
  if (rect.top >= window.innerHeight || rect.bottom <= 0) {
    onArm?.();
  }
  // An element taller than the viewport can never reach `threshold`
  // of itself on screen — for those, whatever intersection is possible
  // counts, so its enter state can never get stuck armed.
  const maxRatio = Math.min(1, window.innerHeight / Math.max(rect.height, 1));
  const effectiveThreshold = Math.min(threshold, maxRatio);
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= effectiveThreshold) {
          observer.disconnect();
          onEnter();
          return;
        }
      }
    },
    { threshold: effectiveThreshold },
  );
  observer.observe(el);
  return () => observer.disconnect();
}
