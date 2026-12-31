import type { Metadata } from "next";
import { PublishedSlideReader } from "../../../../../../components/workspace/published-slide/published-slide-reader";

export const metadata: Metadata = {
  title: "Published slide",
  robots: { index: false, follow: false, nocache: true, noarchive: true },
  referrer: "no-referrer",
};

export default async function Page({
  params,
}: {
  params: Promise<{ presentationId: string; versionId: string; slideId: string }>;
}) {
  const { presentationId, versionId, slideId } = await params;
  return (
    <PublishedSlideReader presentationId={presentationId} versionId={versionId} slideId={slideId} />
  );
}
