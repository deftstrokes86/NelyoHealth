export const lotCode = (v: unknown): v is string =>
  typeof v === "string" && /^SYN-[A-Za-z0-9-]{2,50}$/.test(v);
export const futureDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v + "T00:00:00Z")) &&
  new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v &&
  v > new Date().toISOString().slice(0, 10);
