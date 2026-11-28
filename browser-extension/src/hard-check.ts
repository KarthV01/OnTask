export type HardCheckResult = "passed" | "failed" | "unavailable";

export async function runHardCheck(_hostname: string): Promise<HardCheckResult> {
  // Replace this adapter with the hard check when its implementation is merged.
  return "unavailable";
}
