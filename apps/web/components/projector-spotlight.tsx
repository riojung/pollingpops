import { useLayoutEffect, useRef } from "react";
import styles from "./projector-spotlight.module.css";

const fontSizeProperty = "--spotlight-font-size";

export function ProjectorSpotlight({
  body,
  title,
  layout = "page",
}: {
  body: string;
  title: string;
  layout?: "page" | "canvas";
}) {
  const cardRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bounded = layout === "canvas";

  useLayoutEffect(() => {
    const card = cardRef.current;
    const heading = headingRef.current;
    const stage = card?.parentElement;
    if (!card || !heading || !stage) return;

    const measure = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(stage);
      const stageHeight = bounded
        ? stage.clientHeight
        : document.documentElement.clientHeight -
          stage.getBoundingClientRect().top -
          window.scrollY;
      const availableHeight = stageHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
      const fits = () =>
        card.offsetHeight <= availableHeight && heading.scrollWidth <= heading.clientWidth;
      const setSize = (size: number) => heading.style.setProperty(fontSizeProperty, `${size}px`);

      heading.style.removeProperty(fontSizeProperty);
      if (fits()) return;

      let upper = Math.ceil(parseFloat(getComputedStyle(heading).fontSize));
      // At the CSS minimum, the scroll container can show the rest of the question.
      setSize(0);
      if (!fits()) return;
      let lower = Math.floor(parseFloat(getComputedStyle(heading).fontSize));
      while (upper - lower > 1) {
        const size = Math.floor((lower + upper) / 2);
        setSize(size);
        if (fits()) lower = size;
        else upper = size;
      }
      setSize(lower);
    };

    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(stage);
    observer?.observe(card);
    if (!bounded && stage.previousElementSibling) observer?.observe(stage.previousElementSibling);
    window.addEventListener("resize", measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [body, title, bounded]);

  return (
    <section
      aria-label={bounded ? title : undefined}
      className={
        bounded ? `${styles.bounded} presenter-spotlight` : "live-card presenter-spotlight"
      }
      data-testid="qna-projector-spotlight"
      ref={cardRef}
    >
      <p className="eyebrow">{title}</p>
      <h1 dir="auto" lang="" ref={headingRef}>
        {body}
      </h1>
    </section>
  );
}
