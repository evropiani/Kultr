import type { TrackAnalysis } from '@/audio/analysis'
export const ANALYSES = new Map<string, TrackAnalysis>()
export async function getAnalysis(id: string) { return ANALYSES.get(id) }
export async function allSongs() { return [] }
export async function songsByArtist() { return [] }
export async function putAnalysis(a: TrackAnalysis) { ANALYSES.set(a.songId, a) }
const META = new Map<string, string>()
/** As IndexedDB does it: what is kept is a copy. */
export async function setMeta(key: string, value: unknown) { META.set(key, JSON.stringify(value)) }
export async function getMeta<T>(key: string, fallback: T): Promise<T> { return META.has(key) ? (JSON.parse(META.get(key)!) as T) : fallback }
