export type StatementCadence = "WEEKLY" | "MONTHLY";

export interface CadenceWindow {
  periodStart: string;
  periodEnd: string;
  nextRunOn: string;
}

function parseDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function formatDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function addDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * The window a run covers and the date the schedule should move to. The run on
 * `nextRunOn` covers the full cadence block immediately before that date:
 * the previous 7 days for WEEKLY and the previous calendar month for MONTHLY.
 */
export function cadenceWindow(cadence: StatementCadence, nextRunOn: string): CadenceWindow {
  const runDate = parseDate(nextRunOn);

  if (cadence === "WEEKLY") {
    return {
      periodStart: formatDate(addDays(runDate, -7)),
      periodEnd: formatDate(addDays(runDate, -1)),
      nextRunOn: formatDate(addDays(runDate, 7)),
    };
  }

  const year = runDate.getUTCFullYear();
  const month = runDate.getUTCMonth();
  const day = runDate.getUTCDate();
  const targetLastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  return {
    periodStart: formatDate(new Date(Date.UTC(year, month - 1, 1))),
    periodEnd: formatDate(new Date(Date.UTC(year, month, 0))),
    nextRunOn: formatDate(
      new Date(Date.UTC(year, month + 1, Math.min(day, targetLastDay))),
    ),
  };
}
