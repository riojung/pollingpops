import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/pricing",
  useRouter: () => ({ push: vi.fn() }),
}));
import PricingPage from "./page";

describe("public pricing", () => {
  it("displays hosted plan defaults and the shared Free publishing allowance", () => {
    const markup = renderToStaticMarkup(<PricingPage />);
    const plans = markup.match(/<article\b[^>]*>.*?<\/article>/g) ?? [];
    expect(plans).toHaveLength(3);
    const [free, pro, team] = plans;
    expect(free).toContain("Free · Personal");
    expect(free).toContain("Up to 20 participants per live room");
    expect(free).toContain("five published items shared across Rounds and Surveys");
    expect(free).toContain("30 days of aggregate reports");
    expect(pro).toContain("Pro · Personal");
    expect(pro).toContain("Up to 100 participants per live room");
    expect(pro).toContain("unlimited published Rounds and Surveys");
    expect(pro).toContain("365 days of report retention");
    expect(team).toContain("Team · Organization");
    expect(team).toContain("separate organization-owned workspace");
    expect(team).toContain("Room capacity follows deployment limits");
  });

  it("explains gated features and where to find effective limits", () => {
    const markup = renderToStaticMarkup(<PricingPage />);
    expect(markup).toContain(
      "Feature access depends on the policy for your workspace and your role",
    );
    expect(markup).toContain("When source authoring is enabled, you can run three jobs per month");
    expect(markup).toContain(
      "Where enabled, use cohosting, CSV, JSON and QTI checkpoint-set exports, accountless follow-up, workspace branding and up to 100 source authoring jobs per month",
    );
    expect(markup).toContain("Plan and usage shows your effective workspace limits");
    expect(markup).toContain("Community is free to self-host under Apache 2.0");
    expect(markup).toContain(
      "Your operator configures room capacity, report retention and feature availability",
    );
  });

  it("keeps paid pricing provisional and preserves customer entry points", () => {
    const markup = renderToStaticMarkup(<PricingPage />);
    expect(markup).toContain("$0");
    expect(markup.match(/Pricing under review/g)).toHaveLength(2);
    expect(markup).toContain(
      "Checkout through the offer catalog requires a published offer and enabled checkout",
    );
    expect(markup).toContain("Some deployments offer a direct Stripe upgrade to Pro");
    expect(markup).toContain('href="/account#plan"');
    expect(markup).toContain('href="/account/setup?type=organization"');
    expect(markup).toContain('href="/signin?mode=signup&amp;accountType=personal"');
  });
});
