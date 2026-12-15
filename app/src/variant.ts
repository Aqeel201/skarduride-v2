// Which app this build is: the rider app "SkarduRide" or the driver app "SkarduRide Captain".
// Set at build time by APP_VARIANT (see app.config.js); both share this codebase and backend.
import Constants from 'expo-constants';

export type AppVariant = 'customer' | 'captain';
const fromConfig = Constants.expoConfig?.extra?.variant;
// Web previews can force a variant with ?app=captain.
const fromUrl = typeof window !== 'undefined' && typeof window.location !== 'undefined'
  ? new URLSearchParams(window.location.search).get('app') : null;

export const APP_VARIANT: AppVariant = (fromUrl ?? fromConfig) === 'captain' ? 'captain' : 'customer';
export const IS_CAPTAIN_APP = APP_VARIANT === 'captain';
export const APP_NAME = IS_CAPTAIN_APP ? 'SkarduRide Captain' : 'SkarduRide';
// Where to get the other app (GitHub Releases for now; store links can replace these later).
export const RELEASES_URL = 'https://github.com/Aqeel201/skarduride-v2/releases/latest';
