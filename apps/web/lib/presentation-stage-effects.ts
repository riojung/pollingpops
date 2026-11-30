import type { PresentationSlideTransition } from "@openround/contracts";

export function animatePresentationSlideEntrance(
  element: HTMLElement,
  transition: PresentationSlideTransition = "rise",
): Animation | undefined {
  if (transition === "none") return;

  const options = { easing: "cubic-bezier(0.16, 1, 0.3, 1)", id: "presentation-slide-enter" };
  if (transition === "fade") {
    return element.animate?.([{ opacity: 0 }, { opacity: 1 }], { ...options, duration: 300 });
  }
  if (transition === "slide") {
    return element.animate?.(
      [
        { opacity: 0.76, transform: "translateX(-24px)" },
        { opacity: 1, transform: "translateX(0)" },
      ],
      { ...options, duration: 420 },
    );
  }

  return element.animate?.(
    [
      { opacity: 0.76, transform: "translateY(18px) scale(0.985)" },
      { opacity: 1, transform: "translateY(0) scale(1)" },
    ],
    { ...options, duration: 440 },
  );
}

export function animatePresentationOpinionReveal(element: HTMLElement): () => void {
  const bars = element.querySelectorAll<HTMLElement>(
    "[data-opinion-result-bar], [data-result-chart-bar]",
  );
  const reveals = Array.from(bars, (bar, index) =>
    bar.animate?.([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
      delay: Math.min(index * 25, 150),
      duration: 540,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      fill: "backwards",
      id: "presentation-opinion-reveal",
    }),
  );
  return () => reveals.forEach((reveal) => reveal?.cancel());
}
