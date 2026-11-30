/** A hotel without rooms has startingPrice 0; that is "no price", not free. */
export function hasHotelPrice(price: number | null | undefined): boolean {
  return typeof price === "number" && Number.isFinite(price) && price > 0;
}

export function formatHotelPrice(price: number): string {
  return `NPR ${price.toLocaleString("en-US")}`;
}

/** Guest-facing label: never show a zero price as a real room rate. */
export function guestPriceLabel(price: number | null | undefined): string {
  return hasHotelPrice(price) ? formatHotelPrice(price as number) : "Price on request";
}

/** Admin-facing label: a hotel with no rooms is "No rooms yet". */
export function adminPriceLabel(price: number | null | undefined): string {
  return hasHotelPrice(price) ? formatHotelPrice(price as number) : "No rooms yet";
}
