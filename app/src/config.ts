// Live backend. Override at build time with EXPO_PUBLIC_API_URL.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://skarduride-v2.vercel.app').replace(/\/$/, '');
export const OSRM_URL = 'https://router.project-osrm.org';
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org';
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const SKARDU_CENTER = { lat: 35.2975, lng: 75.6333 };
export const POLL_MS = 4000;
