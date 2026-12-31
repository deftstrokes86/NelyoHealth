const terminal = new Set(["completed", "cancelled", "no-show"]);
export function groupAppointments<T extends { status: string; startsAt: string }>(
  appointments: readonly T[]
) {
  const current = appointments
    .filter((a) => !terminal.has(a.status))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const history = appointments
    .filter((a) => terminal.has(a.status))
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  return { current, history };
}
