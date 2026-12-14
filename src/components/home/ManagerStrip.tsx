import Link from "next/link";
import type { Manager } from "@/lib/data/league";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { firstName } from "@/lib/home/thisSeason";

/**
 * Compact row of every active manager, including the reigning champion
 * (who gets a gold trophy marker on their avatar). Replaces the old
 * full-size manager cards on the home page; accolade badges stay on
 * /managers.
 */
export function ManagerStrip({
  managers,
  reigningChampionFranchiseId,
}: {
  managers: Manager[];
  reigningChampionFranchiseId?: string;
}) {
  return (
    <ul
      data-testid="manager-strip"
      className="grid grid-cols-4 gap-4 sm:grid-cols-5"
    >
      {managers.map((manager) => {
        const isChampion = manager.franchiseId === reigningChampionFranchiseId;
        return (
          <li key={manager.franchiseId} className="min-w-0">
            <Link
              href={`/managers/${manager.franchiseId}`}
              className="group flex flex-col items-center gap-2"
            >
              <span className="relative">
                <ManagerPhoto
                  src={managerPhotoSrc(manager.name)}
                  alt={manager.name}
                  initials={managerInitials(manager.name)}
                  size="sm"
                />
                {isChampion && (
                  <span
                    role="img"
                    aria-label="Reigning champion"
                    title="Reigning champion"
                    className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-gold-400 bg-charcoal-800 text-sm text-gold-300 shadow"
                  >
                    🏆
                  </span>
                )}
              </span>
              <span className="max-w-full truncate text-sm text-ivory group-hover:text-amber group-hover:underline">
                {firstName(manager.name)}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
