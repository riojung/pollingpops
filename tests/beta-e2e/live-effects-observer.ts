import type { Page } from "@playwright/test";

export async function observeLiveEffects(page: Page) {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    const counts: Record<string, number> = {};
    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options);
      if (
        animation.id.startsWith("presentation-") ||
        animation.id.startsWith("round-participant-") ||
        animation.id === "team-recognition"
      ) {
        counts[animation.id] = (counts[animation.id] ?? 0) + 1;
        document.documentElement.dataset.liveAnimations = JSON.stringify(counts);
      }
      if (
        animation.id === "presentation-slide-enter" &&
        animation.effect instanceof KeyframeEffect
      ) {
        document.documentElement.dataset.slideEntrance = JSON.stringify({
          duration: animation.effect.getTiming().duration,
          moves: animation.effect.getKeyframes().some((keyframe) => "transform" in keyframe),
        });
      }
      return animation;
    };

    if (typeof OscillatorNode !== "undefined") {
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (when) {
        const root = document.documentElement;
        root.dataset.liveCueNotes = String(Number(root.dataset.liveCueNotes ?? 0) + 1);
        return start.call(this, when);
      };
    }
  });

  const root = page.locator("html");
  return {
    async animations(id: string) {
      const counts = await root.getAttribute("data-live-animations");
      return Number(JSON.parse(counts ?? "{}")[id] ?? 0);
    },
    async notes() {
      return Number(await root.getAttribute("data-live-cue-notes"));
    },
    async slideEntrance() {
      return JSON.parse((await root.getAttribute("data-slide-entrance")) ?? "null");
    },
  };
}
