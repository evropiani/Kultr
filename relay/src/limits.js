/** More devices than anyone links; past it the longest silent one goes. */
export const MAX_PEERS = 16
/** A queue of 500 songs, encrypted, is about 150 KB. */
export const MAX_MESSAGE = 512 * 1024
/**
 * Messages a connection may send at once, and how many it gets back a second.
 * Dragging the volume of another device is five a second, answered with ten;
 * nobody does that for long. All day at this rate is an eighth of what the free
 * plan has for everyone.
 */
export const BURST = 200
export const PER_SECOND = 3
/** Devices send "ping" every 45 seconds; one that has been silent this long is gone. */
export const STALE_MS = 150_000
