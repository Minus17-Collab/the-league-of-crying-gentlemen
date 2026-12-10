"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * Renders a manager's photo from /public/manager-photos/{slug}.jpg. Until
 * that file is provided, falls back to an initials avatar so the layout
 * never shows a broken image.
 */
export function ManagerPhoto({
  src,
  alt,
  initials,
  size = "md",
}: {
  src: string;
  alt: string;
  initials: string;
  /** md = 112px (default), sm = 64px. */
  size?: "sm" | "md";
}) {
  const [errored, setErrored] = useState(false);
  const box = size === "sm" ? "h-16 w-16 text-base" : "h-28 w-28 text-xl";
  const px = size === "sm" ? 64 : 112;

  if (errored) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex ${box} shrink-0 items-center justify-center rounded-full border-2 border-gold-500 bg-burgundy-800 font-semibold text-gold-300`}
      >
        {initials}
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      width={px}
      height={px}
      className={`${box} shrink-0 rounded-full border-2 border-gold-500 object-cover`}
      onError={() => setErrored(true)}
    />
  );
}
