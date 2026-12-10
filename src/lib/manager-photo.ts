/** Path of a manager's photo under /public/manager-photos, keyed by the
 * lower-cased first name ("Trevon Benjamin" -> /manager-photos/trevon.jpg). */
export function managerPhotoSrc(name: string): string {
  return `/manager-photos/${name.trim().split(/\s+/)[0].toLowerCase()}.jpg`;
}

/** Up to two initials, used when a manager has no photo yet. */
export function managerInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}
