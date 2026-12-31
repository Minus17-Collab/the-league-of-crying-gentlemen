import Link from "next/link";
import type { Metadata } from "next";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { AccoladeBadges } from "@/components/AccoladeBadges";
import { Disclosure } from "@/components/Disclosure";
import { countsFor, getAccolades, type AccoladesResult } from "@/lib/data/accolades";
import { getManagers, type Manager } from "@/lib/data/league";
import { formatOrdinal } from "@/lib/managers/summary";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";

export const metadata: Metadata = {
  title: "Managers",
  description: "All-time manager roster and career records.",
};

function cardEyebrow(manager: Manager): string {
  const first = manager.seasonsActive[0];
  const last = manager.seasonsActive[manager.seasonsActive.length - 1];
  if (manager.inferredRetiredAfterSeason == null) {
    return first == null ? "Active" : `Since ${first}`;
  }
  if (first == null) return "Retired";
  return first === last ? `${first} · Retired` : `${first}–${last} · Retired`;
}

function ManagerCard({
  manager,
  accolades,
}: {
  manager: Manager;
  accolades: AccoladesResult;
}) {
  const retired = manager.inferredRetiredAfterSeason != null;
  const { wins, losses, ties } = manager.record;

  return (
    <Link
      href={`/managers/${manager.franchiseId}`}
      data-testid="manager-card"
      className={`group flex flex-col rounded-xl border border-gold-500/25 bg-charcoal-700 p-5 transition hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-lg hover:shadow-black/30 ${
        retired ? "opacity-80 hover:opacity-100" : ""
      }`}
    >
      <div className="flex items-center gap-4">
        <ManagerPhoto
          src={managerPhotoSrc(manager.name)}
          alt={manager.name}
          initials={managerInitials(manager.name)}
        />
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-widest text-gold-400">
            {cardEyebrow(manager)}
          </div>
          <div className="font-subheading text-lg text-ivory">{manager.name}</div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] uppercase tracking-widest text-gold-400">Record</span>
          <span className="text-sm font-medium tabular-nums text-ivory" data-testid="manager-record">
            {wins}-{losses}{ties > 0 ? `-${ties}` : ""}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] uppercase tracking-widest text-gold-400">Titles</span>
          <span className="text-sm font-medium tabular-nums text-ivory">{manager.titles}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] uppercase tracking-widest text-gold-400">Best finish</span>
          <span className="text-sm font-medium tabular-nums text-ivory">
            {formatOrdinal(manager.bestFinish)}
          </span>
        </div>
      </div>
      <div className="mt-4 [&_.accolade-badges]:justify-start">
        <AccoladeBadges counts={countsFor(accolades, manager.franchiseId)} size="sm" />
      </div>
      <span className="mt-auto pt-3 text-xs text-ivory/40 transition group-hover:text-gold-300">
        View career →
      </span>
    </Link>
  );
}

function ManagerGrid({
  managers,
  accolades,
}: {
  managers: Manager[];
  accolades: AccoladesResult;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {managers.map((manager) => (
        <ManagerCard key={manager.franchiseId} manager={manager} accolades={accolades} />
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
      <p className="max-w-2xl text-sm text-ivory/75">
        Every gentleman who has ever cried in this league, and the receipts.
      </p>
      <Disclosure summary="How managers are tracked">
        <p>
          Timeline inferred from ESPN membership per season. A manager who inherits another
          owner&apos;s ESPN team slot is tracked as a separate franchise, not a continuation.
        </p>
      </Disclosure>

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
