export function animatePresentationSlideEntrance(element: HTMLElement): Animation | undefined {
  return element.animate?.(
    [
      { opacity: 0.76, transform: "translateY(18px) scale(0.985)" },
      { opacity: 1, transform: "translateY(0) scale(1)" },
    ],
    { duration: 440, easing: "cubic-bezier(0.16, 1, 0.3, 1)", id: "presentation-slide-enter" },
  );
}

export function animatePresentationOpinionReveal(element: HTMLElement): () => void {
  const bars = element.querySelectorAll<HTMLElement>("[data-opinion-result-bar]");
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
