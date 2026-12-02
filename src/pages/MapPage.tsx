import type { Backend } from "../lib/api";
import type { Places, UiFilters } from "../lib/types";
import { useMemo } from "react";
import CampusMap from "../components/CampusMap";
import { useAsync } from "../components/ui";

// Карта кампуса для администрации: на метках — число жалоб по месту, переход к обращениям.
export default function MapPage({
  backend,
  filters,
  version,
  drill,
  onFloors,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  drill: (patch: Partial<UiFilters>) => void;
  onFloors?: () => void;
}) {
  const places = useAsync<Places>(() => backend.places({ ...filters, location: "" }), [backend, filters, version]);
  const stats = useMemo(() => {
    const m = new Map<string, { total: number; negative: number }>();
    for (const p of places.data?.places ?? []) m.set(p.name, { total: p.total, negative: p.negative });
    return m;
  }, [places.data]);
  return <CampusMap stats={stats} onDrill={(place) => drill({ location: place })} onFloors={onFloors} />;
}
