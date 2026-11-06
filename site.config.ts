/**
 * Shared site configuration, used at build time (vite.config.ts) and by the server.
 * The public name of the first model lives here so it is written in exactly one place.
 */
export const SITE = {
  name: "Kozmo",
  url: "https://kozmo.example",
  description:
    "Kozmo is an independent AI lab designing and training its own models, end to end. Our first model, Projet @, is in development.",
  modelName: "Projet @",
} as const;

export type PageId = "home" | "research" | "about" | "contact";

export const NAV: { id: PageId; label: string; href: string }[] = [
  { id: "home", label: "Home", href: "/" },
  { id: "research", label: "Research", href: "/research" },
  { id: "about", label: "About", href: "/about" },
  { id: "contact", label: "Contact", href: "/contact" },
];
