// Map colours applied on top of OpenFreeMap "Liberty" (see themeStyle() in mapHtml.ts).
// Light: close to the Google Maps / Careem look (soft grey land, blue water, green parks, white streets, warm main roads).
// Dark: a night map (deep blue-grey, muted roads, readable labels) instead of the old flat OpenFreeMap "dark".
export const MAP_PALETTES = {
  light: {
    background: '#F3F4F1', water: '#9DD3F5', waterText: '#3B7FB0', park: '#C9EBC4', residential: '#ECEEEA', hospital: '#F9E3E3', school: '#F3EEDD',
    sand: '#F2EAD3', ice: '#FFFFFF', aeroway: '#E4E6EA', runway: '#D3D6DB', building: '#E3E4E8', buildingLine: '#D5D7DC', building3d: '#DCDEE3',
    minor: '#FFFFFF', secondary: '#FFFFFF', major: '#FFE7A3', casing: '#D8DBE0', majorCasing: '#F1C55B', path: '#E2E4E8', rail: '#C7CACF', boundary: '#A9A9C4',
    placeText: '#3C4043', roadText: '#5F6368', poiText: '#5F6368', halo: '#FFFFFF',
    route: '#0E7C66', routeCasing: '#075446', pickup: '#0E7C66', drop: '#E5484D',
  },
  dark: {
    background: '#1B2329', water: '#14405E', waterText: '#5D8BB0', park: '#1F3A2E', residential: '#1F282F', hospital: '#2E2327', school: '#2A2A24',
    sand: '#2A2A22', ice: '#2B3540', aeroway: '#252E36', runway: '#323C46', building: '#262F38', buildingLine: '#2E3843', building3d: '#2C3641',
    minor: '#323C47', secondary: '#3B4652', major: '#5B5340', casing: '#1B2329', majorCasing: '#2A2A22', path: '#2B343E', rail: '#3A434D', boundary: '#5A5F7A',
    placeText: '#D7DEE2', roadText: '#9AA6B0', poiText: '#A9B4BC', halo: '#151B20',
    route: '#2BD4A8', routeCasing: '#0B4A3C', pickup: '#2BB594', drop: '#FF6369',
  },
} as const;
