import type { Metadata } from "next";

export function homePreviewVideo(preview?: string | string[]) {
  if (preview === "dark") return undefined;
  return { url: "https://unmumble.online/og-video.mp4?v=4", type: "video/mp4", width: 1200, height: 630 };
}

type PageDetails = {
  path: string;
  title: string;
  description: string;
  preview?: string | string[];
  noindex?: boolean;
};

export function pageMetadata({ path, title, description, preview, noindex }: PageDetails): Metadata {
  const dark = path === "/" && preview === "dark";
  const video = path === "/" && homePreviewVideo(preview);
  const image = {
    url: dark ? "/og-dark.png?v=3" : "/og.png?v=3",
    width: 1200,
    height: 630,
    alt: "Unmumble. Learn to understand spoken English. Listen. Check. Repeat. Hear.",
  };

  return {
    title,
    description,
    ...(noindex ? { robots: "noindex" } : { alternates: { canonical: path } }),
    openGraph: {
      type: video ? "video.other" : "website",
      ...(video && { videos: [video] }),
      title,
      description,
      siteName: "Unmumble",
      url: dark ? "/?preview=dark" : path,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ ...image, url: dark ? "/x-dark.png?v=3" : "/x.png?v=3", height: 600 }],
    },
  };
}
