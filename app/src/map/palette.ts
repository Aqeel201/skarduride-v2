// Map colours applied on top of OpenFreeMap "Liberty" (see googleLook() in mapStyle.ts).
// Light: close to Google Maps (light grey land, white streets, yellow / orange highways, blue water, green parks).
// Dark: close to Google Maps' night mode (deep blue-grey land, grey streets, muted amber highways, readable labels).
export const MAP_PALETTES = {
  light: {
    background: '#F5F5F3', residential: '#EDEEF0', water: '#AADAFF', waterText: '#4A80B8', park: '#C3ECB2', wood: '#CFEBC0', parkLine: '#B2DCA1',
    hospital: '#FBE5E4', school: '#F2EEE2', sand: '#F6EFD9', ice: '#FFFFFF', aeroway: '#E8EAED', runway: '#D5D8DD',
    building: '#E8E9ED', buildingLine: '#DADCE0', building3d: '#E1E3E7',
    minor: '#FFFFFF', minorCasing: '#DFE1E5', secondary: '#FFFFFF', casing: '#D5D8DC',
    primary: '#FFF4C6', primaryCasing: '#EFCF7A', highway: '#FFD966', highwayCasing: '#E8A33D',
    path: '#E3E5E8', pathCasing: '#F5F5F3', rail: '#C4C7CC', boundary: '#9E9EBB',
    cityText: '#202124', placeText: '#3C4043', roadText: '#5F6368', poiText: '#6B6F75', airportText: '#1A73E8', halo: '#FFFFFF', poiIconOpacity: 0.7,
    satRoad: '#FFFFFF', satHighway: '#FCD34D',
    route: '#0E7C66', routeCasing: '#075446', pickup: '#0E7C66', drop: '#E5484D',
  },
  dark: {
    background: '#1E2631', residential: '#222B37', water: '#0F2C47', waterText: '#6E9CC4', park: '#1C3A30', wood: '#1E352D', parkLine: '#24463A',
    hospital: '#2E2730', school: '#2A2B2C', sand: '#2A2A25', ice: '#2C3642', aeroway: '#26303B', runway: '#36404C',
    building: '#28313C', buildingLine: '#303A46', building3d: '#2D3743',
    minor: '#37414E', minorCasing: '#1E2631', secondary: '#414C5A', casing: '#1E2631',
    primary: '#5A5444', primaryCasing: '#2B2A24', highway: '#8F7745', highwayCasing: '#4A3D24',
    path: '#2E3742', pathCasing: '#1E2631', rail: '#3D4652', boundary: '#5D627E',
    cityText: '#E8EAED', placeText: '#C9D1D9', roadText: '#9EA8B4', poiText: '#A3ADB8', airportText: '#8AB4F8', halo: '#171D25', poiIconOpacity: 0.75,
    satRoad: '#FFFFFF', satHighway: '#FCD34D',
    route: '#2BD4A8', routeCasing: '#0B4A3C', pickup: '#2BB594', drop: '#FF6369',
  },
} as const;
