"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const isActive = pathname === href || (href !== "/" && pathname?.startsWith(href + "/"));
  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={`relative flex items-center px-3 font-subheading text-sm tracking-wide transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber ${
        isActive
          ? "text-gold-300 after:bg-gold-400"
          : "text-ivory/75 after:bg-transparent hover:text-ivory hover:after:bg-gold-500/40"
      }`}
    >
      {children}
    </Link>
  );
}
