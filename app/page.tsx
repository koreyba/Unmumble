import type { Metadata } from "next";
import { homePreviewVideo, socialPreviewMetadata } from "@/lib/social-preview";
import { HomeLanding } from "./components/home-landing";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>;
}): Promise<Metadata> {
  const { preview } = await searchParams;
  return socialPreviewMetadata(preview, "home");
}

export default async function Home({ searchParams }: {
  searchParams: Promise<{ view?: string; landing?: string; preview?: string | string[] }>;
}) {
  const { view, landing, preview } = await searchParams;
  const video = homePreviewVideo(preview);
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
    </>
  );
}
