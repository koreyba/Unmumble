import { headers } from "next/headers";
import english from "@/locales/en.json";
import { interfaceLocale } from "./interface-locale";
import { pageMetadata } from "./social-preview";

// A server layout lets client pages and screens also imported by the native
// app keep the server locale loader out of the web and mobile client bundles.
export function MetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}

// Only fixed route names and translated copy belong in public previews.
// Never include a search, a saved word, an account name or a chat ID.
const pages = {
  "/": ["seo.home.title", "seo.home.description"],
  "/library": ["seo.library.title", "seo.library.description"],
  "/extension": ["seo.extension.title", "seo.extension.description"],
  "/ai": ["seo.ai.title", "seo.ai.description"],
  "/beta": ["seo.beta.title", "seo.beta.description"],
} as const;

const appPages = {
  "/practice": ["seo.practice.title", "seo.practice.description"],
  "/chat": ["seo.chat.title", "seo.chat.description"],
  "/videos": ["seo.videos.title", "seo.videos.description"],
  "/progress": ["progress.title", "progress.description"],
  "/settings": ["nav.settings", "seo.settings.description"],
  "/logout": ["nav.signOut", "auth.signingOut"],
  "/plans": ["billing.compare", "billing.pick"],
  "/admin": ["billing.users", "billing.search"],
} as const;

const routes = { ...pages, ...appPages };

const deletionCopy = {
  en: {
    title: "How to Delete Your Unmumble Account",
    description: "Find out how to delete your Unmumble account, which data is removed and how to request help if you can’t sign in.",
  },
  ru: {
    title: "Как удалить аккаунт Unmumble",
    description: "Узнайте, как удалить аккаунт Unmumble, какие данные будут удалены и куда обратиться, если не получается войти.",
  },
  uk: {
    title: "Як видалити обліковий запис Unmumble",
    description: "Інструкція англійською про те, як видалити обліковий запис Unmumble, які дані буде видалено та куди звернутися, якщо не вдається увійти.",
  },
};

export async function localizedMetadata(path: keyof typeof routes | "/delete-account", preview?: string | string[]) {
  const { lang, catalog } = interfaceLocale(await headers());
  if (path === "/delete-account") {
    const copy = deletionCopy[lang === "ru" || lang === "uk" ? lang : "en"];
    return pageMetadata({ path, ...copy });
  }
  const [title, description] = routes[path];
  return pageMetadata({
    path,
    title: `${catalog?.[title] ?? english[title]} | Unmumble`,
    description: catalog?.[description] ?? english[description],
    noindex: Object.hasOwn(appPages, path),
    preview,
  });
}
