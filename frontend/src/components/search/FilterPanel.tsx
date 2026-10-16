import { Check } from "lucide-react";
import Input from "../ui/Input";

export interface Filters {
  location: string;
  minPrice: string;
  maxPrice: string;
  propertyTypes: string[];
  minRating: number | null;
}

const propertyTypeOptions = ["Hotel", "Resort", "Homestay", "Villa"];
const ratingOptions = [4.5, 4.0, 3.5];

export function FilterPanel({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (next: Filters) => void;
}) {
  function toggleType(type: string) {
    const has = filters.propertyTypes.includes(type);
    onChange({
      ...filters,
      propertyTypes: has
        ? filters.propertyTypes.filter((t) => t !== type)
        : [...filters.propertyTypes, type],
    });
  }

  const minNum = Number(filters.minPrice);
  const maxNum = Number(filters.maxPrice);
  const rangeInvalid =
    (filters.minPrice !== "" && (isNaN(minNum) || minNum < 0)) ||
    (filters.maxPrice !== "" && (isNaN(maxNum) || maxNum < 0)) ||
    (filters.minPrice !== "" &&
      filters.maxPrice !== "" &&
      minNum > maxNum);
  const rangeError = rangeInvalid
    ? "Enter a valid range (min below max, no negatives)."
    : "";

  return (
    <aside
      aria-label="Search filters"
      className="neo-raised w-full shrink-0 space-y-6 rounded-card p-5 sm:w-64"
    >
      <div>
        <h3 className="mb-3 text-sm font-semibold">Location</h3>
        <Input
          id="filter-location"
          label="Where to?"
          placeholder="Pokhara, Kathmandu..."
          value={filters.location}
          onChange={(e) => onChange({ ...filters, location: e.target.value })}
        />
      </div>

      <div>
        <h3 className="mb-3 text-sm font-semibold">
          Price Range (NPR / night)
        </h3>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Input
              id="filter-min"
              label="Min"
              type="number"
              min={0}
              placeholder="1000"
              value={filters.minPrice}
              onChange={(e) =>
                onChange({ ...filters, minPrice: e.target.value })
              }
            />
          </div>
          <span className="pt-6 text-ink-soft">–</span>
          <div className="min-w-0 flex-1">
            <Input
              id="filter-max"
              label="Max"
              type="number"
              min={0}
              placeholder="6000"
              value={filters.maxPrice}
              onChange={(e) =>
                onChange({ ...filters, maxPrice: e.target.value })
              }
            />
          </div>
        </div>
        {rangeError && (
          <p className="mt-2 text-xs font-medium text-red-600">{rangeError}</p>
        )}
      </div>

      <div>
        <h3 className="mb-3 text-sm font-semibold">Property type</h3>
        <div className="space-y-2">
          {propertyTypeOptions.map((type) => {
            const checked = filters.propertyTypes.includes(type);
            return (
              <label
                key={type}
                className="flex cursor-pointer items-center gap-2.5 text-sm text-ink"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleType(type)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 items-center justify-center rounded-md transition-all peer-focus-visible:outline-2 peer-focus-visible:outline-brand-500 ${
                    checked
                      ? "bg-brand-600 text-white shadow-[inset_2px_2px_5px_rgb(0_0_0/0.3)]"
                      : "neo-pressed text-transparent"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                </span>
                {type}
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <h3 className="mb-3 text-sm font-semibold">Guest rating</h3>
        <div className="flex flex-wrap gap-2">
          {ratingOptions.map((r) => {
            const selected = filters.minRating === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() =>
                  onChange({
                    ...filters,
                    minRating: selected ? null : r,
                  })
                }
                aria-pressed={selected}
                className={`tnum rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  selected
                    ? "bg-brand-600 text-white shadow-[inset_2px_2px_6px_rgb(0_0_0/0.3)]"
                    : "neo-pressed neo-pressable text-ink-soft"
                }`}
              >
                {r.toFixed(1)}+
              </button>
            );
          })}
        </div>
      </div>

      {(filters.location ||
        filters.minPrice ||
        filters.maxPrice ||
        filters.propertyTypes.length > 0 ||
        filters.minRating) && (
        <button
          type="button"
          onClick={() =>
            onChange({
              location: "",
              minPrice: "",
              maxPrice: "",
              propertyTypes: [],
              minRating: null,
            })
          }
          className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300"
        >
          Clear all filters
        </button>
      )}
    </aside>
  );
}