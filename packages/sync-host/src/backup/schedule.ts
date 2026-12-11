/**
 * When a daily backup is due (#363) - the same rule for the Host's targets and a device's own automatic backup: its time today
 * has passed and nothing ran since then. A device or host that was off at that time catches up when it is back the same day.
 * `dailyAt` is "HH:MM" in local time.
 */
export function dailyDue(dailyAt: string, lastRunAt: string | null, now: Date): boolean {
  const [h, m] = dailyAt.split(':').map(Number) as [number, number]
  const scheduled = new Date(now)
  scheduled.setHours(h, m, 0, 0)
  const lastRun = lastRunAt ? new Date(lastRunAt).getTime() : 0
  return now.getTime() >= scheduled.getTime() && lastRun < scheduled.getTime()
}
