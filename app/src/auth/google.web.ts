// The web build has no Google Sign-In (Android only), so the button is hidden there.
// EXPO_PUBLIC_GOOGLE_PREVIEW=1 shows it (inactive) only for store-screenshot builds.
export const googleAvailable = process.env.EXPO_PUBLIC_GOOGLE_PREVIEW === '1';
export type GoogleResult = { idToken: string; email: string; name: string } | { cancelled: true } | { error: 'unavailable' | 'failed' };
export async function googleSignIn(): Promise<GoogleResult> { return { error: 'unavailable' }; }
export async function googleSignOut() {}
