// Automatic settlement and detached questions must never launch a follow-up.
export function shouldNotifySkip(
  manual: boolean,
  owner: string | null,
  active: string | undefined | null,
  canSteer: boolean,
) {
  return manual && owner !== null && owner === active && canSteer;
}
