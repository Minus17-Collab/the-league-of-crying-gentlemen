import type { Metadata } from "next";
import {
  Geist_Mono,
  Cinzel_Decorative,
  Playfair_Display,
  Lora,
  Great_Vibes,
} from "next/font/google";
import "./globals.css";
import { getLastSuccessfulSyncAt } from "@/lib/data/league";
import Image from "next/image";
import Link from "next/link";
import { NavLink } from "@/components/NavLink";
import { MobileNav } from "@/components/MobileNav";

const SITE_URL = "https://www.thecryinggents.org";

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const cinzelDecorative = Cinzel_Decorative({
  variable: "--font-cinzel-decorative",
  subsets: ["latin"],
  weight: ["400", "700", "900"],
});

const playfairDisplay = Playfair_Display({
  variable: "--font-playfair-display",
  subsets: ["latin"],
});

const lora = Lora({
  variable: "--font-lora",
  subsets: ["latin"],
});

const greatVibes = Great_Vibes({
  variable: "--font-great-vibes",
  subsets: ["latin"],
  weight: "400",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "The League of Crying Gentlemen",
    template: "%s — LCG",
  },
  description: "League history, records, and champions since 2023.",
  openGraph: {
    title: "The League of Crying Gentlemen",
    description: "Fantasy Football Record Book",
    images: ["/og/default.png"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "The League of Crying Gentlemen",
    description: "Fantasy Football Record Book",
    images: ["/og/default.png"],
  },
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: "/icon.png",
    apple: "/apple-touch-icon.png",
  },
  manifest: "/manifest.webmanifest",
};

const NAV_LINKS = [
  { href: "/history", label: "History" },
  { href: "/h2h", label: "H2H" },
  { href: "/managers", label: "Managers" },
  { href: "/draft", label: "Draft" },
  { href: "/hall-of-fame", label: "Hall of Fame" },
];

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const lastSync = await getLastSuccessfulSyncAt();
  const lastUpdated = (lastSync ?? new Date()).toISOString().slice(0, 10);

  return (
    <html
      lang="en"
      className={`${geistMono.variable} ${cinzelDecorative.variable} ${playfairDisplay.variable} ${lora.variable} ${greatVibes.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-charcoal-800 text-ivory">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-gold-500 focus:px-3 focus:py-2 focus:text-charcoal-900"
        >
          Skip to content
        </a>
        <header className="site-header sticky top-0 z-40 border-b border-gold-500/40 bg-burgundy-900/95 shadow-lg shadow-black/30 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6">
            <Link href="/" className="site-brand flex min-w-0 shrink-0 items-center gap-3" aria-label="The League of Crying Gentlemen, home">
              <Image
                src="/brand/logo-mark.png"
                alt=""
                width={40}
                height={40}
                className="h-10 w-10"
                priority
              />
              <span className="hidden font-heading text-lg leading-none tracking-wide text-gold-300 md:inline">
                The League of Crying Gentlemen
              </span>
            </Link>
            <nav aria-label="Main" className="site-nav hidden h-full min-w-0 flex-1 justify-end overflow-x-auto md:flex">
              <ul className="flex h-full items-stretch gap-1">
                {NAV_LINKS.map((link) => (
                  <li key={link.href} className="flex">
                    <NavLink href={link.href}>{link.label}</NavLink>
                  </li>
                ))}
              </ul>
            </nav>
            <MobileNav links={NAV_LINKS} />
          </div>
        </header>
        <main id="main" className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 py-12">
          {children}
        </main>
        <footer className="site-footer border-t border-gold-500/40 bg-burgundy-950 text-sm text-ivory/70">
          <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10 sm:grid-cols-3">
            <div className="flex items-start gap-3">
              <Image src="/brand/logo-mark.png" alt="" width={48} height={48} className="h-12 w-12" />
              <div>
                <p className="font-heading text-gold-300">The League of Crying Gentlemen</p>
                <p className="mt-1 text-xs text-ivory/60">Fantasy football record book, est. 2023.</p>
              </div>
            </div>
            <nav aria-label="Footer">
              <p className="font-subheading text-xs uppercase tracking-widest text-gold-400">Explore</p>
              <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2">
                {NAV_LINKS.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <div>
              <p className="font-subheading text-xs uppercase tracking-widest text-gold-400">The fine print</p>
              <p className="mt-3 text-xs leading-relaxed">
                League records compiled from ESPN Fantasy Football.
                <br />
                Last updated {lastUpdated}.
              </p>
            </div>
          </div>
          <div className="border-t border-gold-500/15 py-4 text-center text-xs text-ivory/40">
            © 2023–{lastUpdated.slice(0, 4)} The League of Crying Gentlemen
          </div>
        </footer>
      </body>
    </html>
  );
}
