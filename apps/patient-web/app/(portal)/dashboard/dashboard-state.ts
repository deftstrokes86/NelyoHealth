export function dashboardReadState<T>(
  status: number,
  items: readonly T[] | null | undefined
): "ready" | "empty" | "unavailable" {
  return status === 200 && Array.isArray(items)
    ? items.length
      ? "ready"
      : "empty"
    : "unavailable";
}
export function upcomingAppointments<T extends { scheduledStart: string; status: string }>(
  items: readonly T[],
  now = Date.now()
): T[] {
  return items
    .filter(
      (a) =>
        Number.isFinite(Date.parse(a.scheduledStart)) &&
        Date.parse(a.scheduledStart) > now &&
        !["cancelled", "completed", "no-show"].includes(a.status)
    )
    .sort((a, b) => Date.parse(a.scheduledStart) - Date.parse(b.scheduledStart));
}
export function canPresentCancellation(
  a: { scheduledStart: string; status: string },
  now = Date.now()
) {
  return ["requested", "confirmed"].includes(a.status) && Date.parse(a.scheduledStart) > now;
}
