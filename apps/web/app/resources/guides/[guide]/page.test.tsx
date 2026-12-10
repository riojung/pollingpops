import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { contextualHelpEvidence, contextualHelpTopics } from "../../../../lib/contextual-help";
import { isWorkspaceSessionPath } from "../../../../lib/idle-session";
import PublicGuidePage, { generateMetadata, generateStaticParams } from "./page";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("../../../../components/site-header", () => ({ SiteHeader: () => <header /> }));
vi.mock("../../../../components/site-footer", () => ({ SiteFooter: () => <footer /> }));

describe("public contextual Help guides", () => {
  it("renders the cited steps in English without a workspace session", async () => {
    const guideIds = new Set<string>();
    for (const topic of contextualHelpTopics) {
      const evidence = contextualHelpEvidence(topic)!;
      const { pathname, hash } = new URL(evidence.href, "https://example.test");
      const guide = pathname.split("/").at(-1)!;
      guideIds.add(guide);
      const params = Promise.resolve({ guide });
      const markup = renderToStaticMarkup(await PublicGuidePage({ params }));

      expect(isWorkspaceSessionPath(pathname)).toBe(false);
      expect(markup).toContain('lang="en-CA"');
      expect(markup).toContain(`id="${hash.slice(1)}"`);
      expect(markup).toContain(renderToStaticMarkup(<h1>{evidence.guideTitle}</h1>));
      for (const step of evidence.steps) {
        expect(markup).toContain(renderToStaticMarkup(<h3>{step.title}</h3>));
        expect(markup).toContain(renderToStaticMarkup(<p>{step.body}</p>));
      }
      expect(await generateMetadata({ params })).toMatchObject({
        title: evidence.guideTitle,
        alternates: { canonical: pathname },
      });
    }
    expect(generateStaticParams()).toEqual([...guideIds].map((guide) => ({ guide })));
  });

  it.each(["unknown", "sign-in", "__proto__"])("returns not found for %s", async (guide) => {
    const params = Promise.resolve({ guide });
    await expect(PublicGuidePage({ params })).rejects.toThrow("NOT_FOUND");
  });
});
