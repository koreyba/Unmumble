import type { Metadata } from "next";

const title = "Unmumble — Learn to understand spoken English.";
const description = "Listen. Check. Repeat. Hear.";

export function homePreviewVideo(preview?: string | string[]) {
  if (preview === "dark") return undefined;
  return { url: "https://unmumble.online/og-video.mp4?v=4", type: "video/mp4", width: 1200, height: 630 };
}

export function socialPreviewMetadata(
  preview?: string | string[],
  page: "home" | "other" = "other",
): Pick<Metadata, "openGraph" | "twitter"> {
  const dark = preview === "dark";
  const video = page === "home" && homePreviewVideo(preview);
  const image = {
    url: dark ? "/og-dark.png?v=3" : "/og.png?v=3",
    width: 1200,
    height: 630,
    alt: "Unmumble. Learn to understand spoken English. Listen. Check. Repeat. Hear.",
  };

  return {
    openGraph: {
      type: video ? "video.other" : "website",
      ...(video && { videos: [video] }),
      title,
      description,
      siteName: "Unmumble",
      url: dark ? "/?preview=dark" : "/",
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
