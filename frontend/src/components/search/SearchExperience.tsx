"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SearchX, SlidersHorizontal, X } from "lucide-react";
import { FilterPanel, type Filters } from "./FilterPanel";
import RecommendationCard from "./RecommendationCard";
import { Select } from "@/components/ui/Select";
import { postEvent } from "@/lib/events";
import type { Hotel } from "@/types";

const sortOptions = [
  { value: "recommended", label: "Recommended" },
  { value: "price", label: "Price: low to high" },
  { value: "rating", label: "Top rated" },
];

const EMPTY_FILTERS: Filters = {
  location: "",
  minPrice: "",
  maxPrice: "",
  propertyTypes: [],
  minRating: null,
};

export function SearchExperience({
  hotels,
  initialLocation,
}: {
  hotels: Hotel[];
  initialLocation: string;
}) {
  const [filters, setFilters] = useState<Filters>({
    ...EMPTY_FILTERS,
    location: initialLocation,
  });

  const [sort, setSort] = useState("recommended");
  const [sheetOpen, setSheetOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetCloseRef = useRef<HTMLButtonElement>(null);

  // Search events feed the location-affinity prior: debounced, deduped, and
  // only for non-empty text (design doc §3 — search is 0.05 weight for geo
  // priors, never hotel affinity).
  const lastTrackedQuery = useRef<string | null>(null);
  const location = filters.location;
  useEffect(() => {
    const query = location.trim();
    if (!query) return;
    const timer = setTimeout(() => {
      if (lastTrackedQuery.current !== query) {
        lastTrackedQuery.current = query;
        postEvent("search", "search", { source_surface: "search", query });
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [location]);

  const results = useMemo(() => {
    const min = filters.minPrice ? Number(filters.minPrice) : null;
    const max = filters.maxPrice ? Number(filters.maxPrice) : null;
    const locationQuery = filters.location.trim().toLowerCase();

    let filtered = hotels.filter((hotel) => {
      if (
        locationQuery &&
        !hotel.location.toLowerCase().includes(locationQuery) &&
        !hotel.name.toLowerCase().includes(locationQuery)
      ) {
        return false;
      }

      if (min !== null && hotel.startingPrice < min) return false;
      if (max !== null && hotel.startingPrice > max) return false;
      if (
        filters.propertyTypes.length > 0 &&
        !filters.propertyTypes.includes(hotel.propertyType)
      )
        return false;
      if (filters.minRating !== null && hotel.rating < filters.minRating)
        return false;

      return true;
    });

    if (sort === "price")
      filtered = [...filtered].sort(
        (a, b) => a.startingPrice - b.startingPrice,
      );
    if (sort === "rating")
      filtered = [...filtered].sort((a, b) => b.rating - a.rating);

    return filtered;
  }, [filters, hotels, sort]);

  // Bottom sheet: focus the close button on open, return focus on close,
  // lock page scroll while open, Esc dismisses.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!sheetOpen) {
      if (wasOpen.current) triggerRef.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    sheetCloseRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSheetOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sheetOpen]);

  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (filters.location.trim())
    chips.push({
      key: "location",
      label: filters.location.trim(),
      clear: () => setFilters({ ...filters, location: "" }),
    });
  if (filters.minPrice || filters.maxPrice)
    chips.push({
      key: "price",
      label: `NPR ${filters.minPrice || "0"} - ${filters.maxPrice || "any"}`,
      clear: () => setFilters({ ...filters, minPrice: "", maxPrice: "" }),
    });
  for (const type of filters.propertyTypes)
    chips.push({
      key: `type-${type}`,
      label: type,
      clear: () =>
        setFilters({
          ...filters,
          propertyTypes: filters.propertyTypes.filter((t) => t !== type),
        }),
    });
  if (filters.minRating !== null)
    chips.push({
      key: "rating",
      label: `${filters.minRating.toFixed(1)}+ rating`,
      clear: () => setFilters({ ...filters, minRating: null }),
    });

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">
          Search stays
        </h1>
        <div className="flex items-center gap-2">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setSheetOpen(true)}
            className="neo-pressed neo-pressable relative flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-ink md:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Filters
            {chips.length > 0 && (
              <span
                aria-label={`${chips.length} filters active`}
                className="tnum flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1 text-[11px] font-bold text-white"
              >
                {chips.length}
              </span>
            )}
          </button>
          <Select
            value={sort}
            onChange={setSort}
            options={sortOptions}
          />
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <p className="tnum mr-1 text-sm text-ink-soft">
          {results.length} {results.length === 1 ? "stay" : "stays"}
        </p>
        {chips.map((chip) => (
          <span
            key={chip.key}
            className="neo-pressed flex items-center gap-1.5 rounded-full py-1 pl-3 pr-1.5 text-xs font-semibold text-ink"
          >
            {chip.label}
            <button
              type="button"
              onClick={chip.clear}
              aria-label={`Remove ${chip.label} filter`}
              className="rounded-full p-0.5 text-ink-soft transition-colors hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        {chips.length > 0 && (
          <button
            type="button"
            onClick={() => setFilters(EMPTY_FILTERS)}
            className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300"
          >
            Clear all
          </button>
        )}
      </div>

      <div className="flex flex-col gap-6 md:flex-row">
        <div className="hidden md:block">
          <FilterPanel filters={filters} onChange={setFilters} />
        </div>

        {results.length > 0 ? (
          <div className="grid flex-1 grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {results.map((hotel, i) => (
              <div
                key={hotel.id}
                className="reveal"
                style={{ "--reveal-delay": `${Math.min(i, 8) * 60}ms` } as React.CSSProperties}
              >
                <RecommendationCard
                  hotel={hotel}
                  surface="search"
                  list={results.map((h) => h.id).join(",")}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center rounded-card bg-surface/60 px-6 py-20 text-center">
            <span className="neo-sm flex h-14 w-14 items-center justify-center rounded-full text-ink-soft">
              <SearchX className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-4 text-lg font-bold">No stays match those filters</p>
            <p className="mt-1 max-w-sm text-sm leading-relaxed text-ink-soft">
              Try widening your price range, clearing the property type filters,
              or searching a different destination.
            </p>
            <button
              type="button"
              onClick={() => setFilters(EMPTY_FILTERS)}
              className="btn-primary mt-6 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
            >
              Clear all filters
            </button>
          </div>
        )}
      </div>

      {sheetOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-brand-950/50 md:hidden"
          onClick={() => setSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search filters"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-modal bg-bg p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-display text-lg font-bold">Filters</p>
              <button
                ref={sheetCloseRef}
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label="Close filters"
                className="neo-sm neo-pressable rounded-full p-2 text-ink"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <FilterPanel filters={filters} onChange={setFilters} />
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              className="btn-primary tnum mt-4 w-full rounded-full bg-brand-600 py-3 text-sm font-semibold text-white hover:bg-brand-700"
            >
              Show {results.length} {results.length === 1 ? "stay" : "stays"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
