import type { Metadata } from "next";
import { homePreviewVideo } from "@/lib/social-preview";
import { localizedMetadata } from "@/lib/page-metadata";
import { HomeLanding } from "./components/home-landing";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>;
}): Promise<Metadata> {
  const { preview } = await searchParams;
  return localizedMetadata("/", preview);
}

export default async function Home({ searchParams }: {
  searchParams: Promise<{ view?: string; landing?: string; preview?: string | string[] }>;
}) {
  const { view, landing, preview } = await searchParams;
  const video = homePreviewVideo(preview);
  const { description } = await localizedMetadata("/", preview);
  const site = { name: "Unmumble", url: "https://unmumble.online/" };
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", ...site },
      {
        "@type": "WebApplication",
        ...site,
        description,
        applicationCategory: "EducationalApplication",
        operatingSystem: "Any",
      },
    ],
  };
  return (
    <>
      {/* vinext renders the video URL and dimensions, but omits these two properties. */}
      {video && (
        <>
          <meta property="og:video:secure_url" content={video.url} />
          <meta property="og:video:type" content={video.type} />
        </>
      )}
      <HomeLanding view={view} landing={landing} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{
        __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
      }} />
    </>
  );
}
