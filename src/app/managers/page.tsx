import Link from "next/link";
import type { Metadata } from "next";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { AccoladeBadges } from "@/components/AccoladeBadges";
import { countsFor, getAccolades, type AccoladesResult } from "@/lib/data/accolades";
import { getManagers } from "@/lib/data/league";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";

export const metadata: Metadata = {
  title: "Managers",
  description: "All-time manager roster and career records.",
};

function ManagerBanner({
  manager,
  accolades,
}: {
  manager: Awaited<ReturnType<typeof getManagers>>[number];
  accolades: AccoladesResult;
}) {

  return (
    <Link
      href={`/managers/${manager.franchiseId}`}
      className="group flex w-full flex-col items-center gap-3 rounded-lg border-2 border-gold-500 bg-burgundy-800 p-5 text-center transition hover:border-gold-300 sm:w-[calc(50%-0.75rem)] lg:w-[calc(33.333%-1rem)]"
    >
      <ManagerPhoto src={managerPhotoSrc(manager.name)} alt={manager.name} initials={managerInitials(manager.name)} />
      <span className="flex items-center gap-2 rounded bg-gradient-to-r from-gold-700 via-gold-500 to-gold-700 px-3 py-1 text-sm font-semibold capitalize text-charcoal-900 shadow group-hover:from-gold-600 group-hover:via-gold-400 group-hover:to-gold-600">
        {manager.name}
      </span>
      <AccoladeBadges counts={countsFor(accolades, manager.franchiseId)} size="sm" />
      <span className="text-xs text-ivory/75">
        Seasons: {manager.seasonsActive.join(", ")}
      </span>
      {manager.inferredRetiredAfterSeason ? (
        <span className="text-xs text-ivory/60">Left after {manager.inferredRetiredAfterSeason}</span>
      ) : (
        <span className="text-xs font-medium text-gold-400">Active</span>
      )}
    </Link>
  );
}

function ManagerGrid({
  managers,
  accolades,
}: {
  managers: Awaited<ReturnType<typeof getManagers>>;
  accolades: AccoladesResult;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-6">
      {managers.map((manager) => (
        <ManagerBanner
          key={manager.franchiseId}
          manager={manager}
          accolades={accolades}
        />
      ))}
    </div>
  );
}

export default async function ManagersPage() {
  const [managers, accolades] = await Promise.all([getManagers(), getAccolades()]);

  const active = managers.filter((m) => !m.inferredRetiredAfterSeason);
  const retired = managers.filter((m) => m.inferredRetiredAfterSeason);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-3xl tracking-wide text-gold-300">Managers</h1>
      <p className="max-w-2xl text-sm text-ivory">
        Timeline inferred from ESPN membership per season. A manager who inherits another owner&apos;s
        ESPN team slot is tracked as a separate franchise, not a continuation.
      </p>

      <section className="flex flex-col gap-3">
        <h2 className="font-subheading text-lg text-gold-300">Active</h2>
        <ManagerGrid managers={active} accolades={accolades} />
      </section>

      {retired.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-subheading text-lg text-ivory/75">Retired</h2>
          <ManagerGrid managers={retired} accolades={accolades} />
        </section>
      )}
    </div>
  );
}
