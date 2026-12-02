import { useLayoutEffect, useRef } from "react";

const fontSizeProperty = "--spotlight-font-size";

export function ProjectorSpotlight({ body, title }: { body: string; title: string }) {
  const cardRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const heading = headingRef.current;
    const stage = card?.parentElement;
    if (!card || !heading || !stage) return;

    const measure = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(stage);
      const stageTop = stage.getBoundingClientRect().top + window.scrollY;
      const availableHeight =
        document.documentElement.clientHeight -
        stageTop -
        parseFloat(paddingTop) -
        parseFloat(paddingBottom);
      const fits = () =>
        card.offsetHeight <= availableHeight && heading.scrollWidth <= heading.clientWidth;
      const setSize = (size: number) => heading.style.setProperty(fontSizeProperty, `${size}px`);

      heading.style.removeProperty(fontSizeProperty);
      if (fits()) return;

      let upper = Math.ceil(parseFloat(getComputedStyle(heading).fontSize));
      // The CSS minimum keeps the full question readable via ordinary page scrolling.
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
    if (stage.previousElementSibling) observer?.observe(stage.previousElementSibling);
    window.addEventListener("resize", measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [body, title]);

  return (
    <section
      className="live-card presenter-spotlight"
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
