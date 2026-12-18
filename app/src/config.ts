// Live backend. Override at build time with EXPO_PUBLIC_API_URL.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://skarduride-v2.vercel.app').replace(/\/$/, '');
export const OSRM_URL = 'https://router.project-osrm.org';
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org';
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
// v2.3 P3: dark mode recolours Liberty itself (src/map/palette.ts); OpenFreeMap 'dark' kept only as a reference.
export const MAP_STYLE_URL_DARK = 'https://tiles.openfreemap.org/styles/dark';
export const SKARDU_CENTER = { lat: 35.2975, lng: 75.6333 };
export const POLL_MS = 3000; // captain 'waiting for requests' poll; all live intervals: src/live/policy.ts
// Google Sign-In: Web OAuth client ID (public identifier; it is the ID-token audience the backend checks).
export const GOOGLE_WEB_CLIENT_ID = '884166827230-so5q7nr96theko8ohvbqqdn5v1026l3h.apps.googleusercontent.com';

// Support / contact email shown everywhere in the apps (Help & safety, How-to guide).
export const SUPPORT_EMAIL = 'skarduride.support@gmail.com';
export const supportMailto = (subject: string) => `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
