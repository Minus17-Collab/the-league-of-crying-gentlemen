import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Records moved",
  description: "League records now live in the Hall of Fame.",
};

/**
 * Records merged into the Hall of Fame. The site is a static export with
 * no server redirects, so old /records links land here and bounce.
 */
export default function RecordsMoved() {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <meta httpEquiv="refresh" content="0; url=/hall-of-fame" />
      <h1 className="font-heading text-3xl tracking-wide text-gold-300">Records have moved</h1>
      <p className="text-sm text-ivory/75">League records are now part of the Hall of Fame.</p>
      <Link href="/hall-of-fame" className="rounded-full border border-gold-500/50 px-5 py-2 text-gold-300 hover:border-gold-300">
        Go to the Hall of Fame →
      </Link>
    </div>
  );
}
