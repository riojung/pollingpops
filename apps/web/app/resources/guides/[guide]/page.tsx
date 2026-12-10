import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteFooter } from "../../../../components/site-footer";
import { SiteHeader } from "../../../../components/site-header";
import styles from "../../../../components/public-resources-page.module.css";
import { contextualHelpGuideIds } from "../../../../lib/contextual-help";
import { findHelpGuide } from "../../../../lib/help-feature-guides";

type PageProps = { params: Promise<{ guide: string }> };

function getPublicGuide(id: string) {
  return contextualHelpGuideIds.includes(id) ? findHelpGuide(id) : undefined;
}

export function generateStaticParams() {
  return contextualHelpGuideIds.map((guide) => ({ guide }));
}

export async function generateMetadata({ params }: PageProps) {
  const guide = getPublicGuide((await params).guide);
  return guide
    ? {
        title: guide.title,
        description: guide.summary,
        alternates: { canonical: `/resources/guides/${guide.id}` },
      }
    : {};
}

export default async function PublicGuidePage({ params }: PageProps) {
  const guide = getPublicGuide((await params).guide);
  if (!guide) notFound();

  return (
    <>
      <SiteHeader />
      <main className={styles.page} id="main" lang="en-CA">
        <div className="shell">
          <Link className={styles.back} href="/resources">
            ← All resources
          </Link>
          <header className={`${styles.hero} ${styles.articleHero}`}>
            <h1>{guide.title}</h1>
            <p>{guide.summary}</p>
          </header>
          <article className={styles.article} aria-label={guide.title}>
            <section aria-labelledby="before-you-start">
              <h2 id="before-you-start">Before you start</h2>
              <ul>
                {guide.before.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
            <section id="steps" aria-labelledby="steps-title" tabIndex={-1}>
              <h2 id="steps-title">Step-by-step guide</h2>
              <ol>
                {guide.steps.map((step) => (
                  <li key={step.title}>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </li>
                ))}
              </ol>
            </section>
            <section aria-labelledby="success-check">
              <h2 id="success-check">Success check</h2>
              <p>{guide.check}</p>
            </section>
            <section aria-labelledby="guide-notes">
              <h2 id="guide-notes">Good to know</h2>
              <ul>
                {guide.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="troubleshooting">
              <h2 id="troubleshooting">Troubleshooting</h2>
              <dl>
                {guide.troubleshooting.map(({ symptom, fix }) => (
                  <div key={symptom}>
                    <dt>{symptom}</dt>
                    <dd>{fix}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </article>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
