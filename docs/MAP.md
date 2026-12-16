# Map look and data sources

All map data is free, needs no API key and no account. Google Maps APIs are **not** used (no billing).

| What | Source | Licence / terms | Credit shown on the map |
|---|---|---|---|
| Drawn map (default) | OpenFreeMap "Liberty" vector style, OpenStreetMap data | OpenFreeMap: free, no key; data ODbL | "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" |
| Satellite (button) | EOxCloudless **2016** (Sentinel-2 cloudless 2016) by EOX IT Services GmbH, `tiles.maps.eox.at/.../s2cloudless_3857/...` | CC BY 4.0. EOX FAQ: the free 2016 endpoint may be used as a basemap in commercial mobile apps with attribution and reasonable traffic, no SLA (https://cloudless.eox.at/documentation/faq) | "EOxCloudless 2016 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)" |
| Turn-by-turn | "Google Maps" button opens the Google Maps app / website (deep link, free) | - | - |

Not used, on purpose:
- EOX 2018+ years: CC BY-NC-SA, non-commercial only.
- Esri World Imagery: needs Esri software or an ArcGIS subscription; Living Atlas content not for commercial use.
- Google / Bing tiles: need keys, billing or forbid direct tile use.

Satellite imagery is 10 m per pixel (tiles up to zoom 14): good for the valley, river, airport and fields, blurry at street
level. The imagery is only downloaded after the user picks Satellite; the choice is remembered on the phone.

Code: `app/src/map/mapStyle.ts` (Google-like recolouring + satellite patch, runs inside the WebView), `palette.ts`
(light + dark colours), `MapTypeButton.tsx` + `mapType.ts` (the switch), `mapHtml.ts` (page, self-healing).
Tests: `app/test/mapStyle.test.ts`.
