/** Profiles as they are written down: without the passwords that are for this tab only. */
export function savedProfiles<T extends { password: string; sessionOnly?: boolean }>(profiles: T[]): T[] {
  return profiles.map((profile) => (profile.sessionOnly ? { ...profile, password: '' } : profile))
}
