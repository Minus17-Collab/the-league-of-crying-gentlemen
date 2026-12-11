import Link from "next/link";
import type { Metadata } from "next";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { AccoladeBadges } from "@/components/AccoladeBadges";
import { Disclosure } from "@/components/Disclosure";
import { countsFor, getAccolades, type AccoladesResult } from "@/lib/data/accolades";
import { getManagers, type Manager } from "@/lib/data/league";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { formatRecord, ordinal } from "@/lib/managers/summary";

export const metadata: Metadata = {
  title: "Managers",
  description: "All-time manager roster and career records.",
};

function tenure(manager: Manager): string {
  const seasons = manager.seasonsActive;
  const first = seasons[0];
  const last = seasons[seasons.length - 1];
  if (first === undefined || last === undefined) return manager.inferredRetiredAfterSeason ? "Retired" : "Active";
  if (!manager.inferredRetiredAfterSeason) return `Since ${first}`;
  return first === last ? `${first} · Retired` : `${first}–${last} · Retired`;
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-charcoal-800/60 px-2 py-2">
      <span className="text-[10px] uppercase tracking-widest text-ivory/50">{label}</span>
      <span className="text-base font-semibold tabular-nums text-ivory" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

function ManagerCard({
  manager,
  accolades,
  retired,
}: {
  manager: Manager;
  accolades: AccoladesResult;
  retired: boolean;
}) {
  const { career } = manager;
  return (
    <Link
      href={`/managers/${manager.franchiseId}`}
      data-testid="manager-card"
      className={`group flex w-full flex-col gap-4 rounded-xl sm:w-[calc(50%-0.5rem)] lg:w-[calc(33.333%-0.667rem)] border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-5 shadow-lg shadow-black/20 transition hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-lg hover:shadow-black/30 ${
        retired ? "opacity-80 hover:opacity-100" : ""
      }`}
    >
      <div className="flex items-center gap-4">
        <ManagerPhoto
          src={managerPhotoSrc(manager.name)}
          alt={manager.name}
          initials={managerInitials(manager.name)}
          size="sm"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[11px] uppercase tracking-widest text-gold-400">{tenure(manager)}</span>
          <span className="font-subheading text-lg capitalize text-ivory">{manager.name}</span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Record" value={formatRecord(career)} testId="manager-record" />
        <Stat label="Titles" value={String(career.titles)} />
        <Stat label="Best finish" value={career.bestFinish == null ? "—" : ordinal(career.bestFinish)} />
      </div>

      <div className="[&_.accolade-badges]:justify-start">
        <AccoladeBadges counts={countsFor(accolades, manager.franchiseId)} size="sm" />
      </div>

      <span className="mt-auto text-xs text-ivory/40 transition group-hover:text-gold-300">
        View career →
      </span>
    </Link>
  );
}

function ManagerGrid({
  managers,
  accolades,
  retired = false,
}: {
  managers: Manager[];
  accolades: AccoladesResult;
  retired?: boolean;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-4">
      {managers.map((manager) => (
        <ManagerCard key={manager.franchiseId} manager={manager} accolades={accolades} retired={retired} />
      ))}
    </div>
  );
}

export default async function ManagersPage() {
  const [managers, accolades] = await Promise.all([getManagers(), getAccolades()]);

  const active = managers.filter((m) => !m.inferredRetiredAfterSeason);
  const retired = managers.filter((m) => m.inferredRetiredAfterSeason);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3 border-b border-gold-500/20 pb-6">
        <h1 className="font-heading text-3xl tracking-wide text-gold-300">Managers</h1>
        <p className="max-w-2xl text-ivory/75">
          Every gentleman who has ever cried in this league, and the receipts.
        </p>
        <Disclosure summary="How managers are tracked">
          <p>
            Timeline inferred from ESPN membership per season. A manager who inherits another
            owner&apos;s ESPN team slot is tracked as a separate franchise, not a continuation.
          </p>
        </Disclosure>
      </header>

      <section className="flex flex-col gap-4">
        <h2 className="font-subheading text-lg tracking-wide text-gold-400">Active</h2>
        <ManagerGrid managers={active} accolades={accolades} />
      </section>

      {retired.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="font-subheading text-lg tracking-wide text-ivory/75">Retired</h2>
          <ManagerGrid managers={retired} accolades={accolades} retired />
        </section>
      )}
    </div>
  );
}
