import { z } from 'zod'

/** Roughly matches this widget's previous typical auto-fit size at the device default. */
export const DEFAULT_SIZE_RATIO = 0.9

export const IemConfigSchema = z.object({
  sizeRatio: z.number().positive().optional(),
  /** Desk inputs left out of this widget (⋯ menu) - by the desk's input number; absent: every input the stage map names. */
  hiddenChannels: z.array(z.number().int().min(1)).optional(),
})
export type IemConfig = z.infer<typeof IemConfigSchema>
