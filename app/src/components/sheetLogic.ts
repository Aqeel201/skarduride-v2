// Pure helpers for the slide-up sheet (unit tested in test/sheet.test.ts).

/** Where a released drag settles: a quick flick decides, otherwise the nearer end. true = open. */
export function sheetSnap(current: number, openHeight: number, velocityY: number): boolean {
  if (openHeight <= 0) return false;
  if (velocityY < -0.35) return true;   // flicked up
  if (velocityY > 0.35) return false;   // flicked down
  return current > openHeight / 2;
}

/** Captain idle sheet: open on its own when new requests arrive (count goes up), never close the user's choice. */
export function autoOpenOnRequests(prevCount: number, count: number): boolean {
  return count > prevCount && count > 0;
}

/** Rider ride sheet default: open while searching (cancel is there), compact once a captain is assigned. */
export function rideSheetDefaultOpen(status: string): boolean {
  return status === 'searching';
}
