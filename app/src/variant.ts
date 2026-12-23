// Which app this build is: the rider app "Skardu Ride" or the driver app "Skardu Ride Captain".
// Set at build time by APP_VARIANT (see app.config.js); both share this codebase and backend.
import Constants from 'expo-constants';

export type AppVariant = 'customer' | 'captain';
const fromConfig = Constants.expoConfig?.extra?.variant;
// Web previews can force a variant with ?app=captain.
const fromUrl = typeof window !== 'undefined' && typeof window.location !== 'undefined'
  ? new URLSearchParams(window.location.search).get('app') : null;

export const APP_VARIANT: AppVariant = (fromUrl ?? fromConfig) === 'captain' ? 'captain' : 'customer';
/** The variant this bundle was built as (app.config.js). Differs from APP_VARIANT only in a web preview with ?app=. */
export const BUILT_VARIANT: AppVariant = fromConfig === 'captain' ? 'captain' : 'customer';
/** Version names per app, for web previews that switch variant by URL (the phone reads its own from expoConfig).
 *  Kept equal to app.config.js by test/version.test.ts. */
export const VARIANT_VERSIONS: Record<AppVariant, string> = { customer: '2.3.11', captain: '1.1.12' };
/** Store build (app.config.js STORE): 'amazon' hides the APK self-updater, APK download links and Google sign-in. */
export const STORE: string | null = Constants.expoConfig?.extra?.store ?? null;
export const IS_AMAZON = STORE === 'amazon';
export const IS_CAPTAIN_APP = APP_VARIANT === 'captain';
export const APP_NAME = IS_CAPTAIN_APP ? 'Skardu Ride Captain' : 'Skardu Ride'; // display name (space since 23 Dec 2026)
// Where to get the other app (GitHub Releases for now; store links can replace these later).
export const RELEASES_URL = 'https://github.com/Aqeel201/skarduride-v2/releases/latest';
