import Link from "next/link";
import { SiteFooter } from "../../components/site-footer";
import { SiteHeader } from "../../components/site-header";
import styles from "./pricing.module.css";

export const metadata = { title: "Pricing" };

export default function PricingPage() {
  return (
    <>
      <SiteHeader />
      <main className="shell page-main" id="main" lang="en-CA">
        <div className="section-heading">
          <p className="eyebrow">Plans and pricing</p>
          <h1 style={{ fontSize: "clamp(2.8rem, 7vw, 5.4rem)" }}>
            Start free. Plan for growing audiences.
          </h1>
          <p className="lead">
            Compare hosted plan defaults. Deployment limits can lower room capacity. Feature access
            depends on the policy for your workspace and your role.
          </p>
        </div>
        <div className={`pricing-grid ${styles.plans}`}>
          <article className="card">
            <span className="status-pill">Free · Personal</span>
            <h2 style={{ marginTop: 28 }}>$0</h2>
            <p>
              Up to 20 participants per live room, five published items shared across Rounds and
              Surveys, and 30 days of aggregate reports. Run the core Recovery Loop in a live Round
              with optional Q&A. When source authoring is enabled, you can run three jobs per month.
            </p>
            <Link className="button-quiet" href="/signin?mode=signup&accountType=personal">
              Create an account
            </Link>
          </article>
          <article className="card">
            <span className="status-pill">Pro · Personal</span>
            <h2 style={{ marginTop: 28 }}>Pricing under review</h2>
            <p>
              Up to 100 participants per live room, unlimited published Rounds and Surveys, and 365
              days of report retention. Where enabled, use cohosting, CSV, JSON and QTI
              checkpoint-set exports, accountless follow-up, workspace branding and up to 100 source
              authoring jobs per month.
            </p>
            <Link className="button" href="/account#plan">
              Manage personal plan
            </Link>
          </article>
          <article className="card">
            <span className="status-pill">Team · Organization</span>
            <h2 style={{ marginTop: 28 }}>Pricing under review</h2>
            <p>
              Organization administrators manage creator licenses and access. Each licensed creator
              gets a separate organization-owned workspace. Room capacity follows deployment limits,
              and reports are retained for 365 days by default.
            </p>
            <Link className="button-quiet" href="/account/setup?type=organization">
              Set up an organization
            </Link>
          </article>
        </div>
        <p className="notice" style={{ marginTop: 28 }}>
          In Account, Plan and usage shows your effective workspace limits and any published
          personal offers. Organization billing administrators can review published offers in
          organization billing. Checkout through the offer catalog requires a published offer and
          enabled checkout. Some deployments offer a direct Stripe upgrade to Pro.
        </p>
        <p>
          Community is free to self-host under Apache 2.0. Your operator configures room capacity,
          report retention and feature availability.
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
