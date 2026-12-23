// One codebase, two Android apps (Expo "app variants").
//   APP_VARIANT unset / "customer" -> Skardu Ride          (com.skarduride.app, updates over v2.1.x)
//   APP_VARIANT=captain            -> Skardu Ride Captain  (com.skarduride.captain, separate install)
// Display names got a space on 23 Dec 2026 (Rider 2.3.11 / Captain 1.1.12); package names, slugs, schemes and URLs did NOT change.
// Both talk to the same backend and use the same login (phone OTP / Google).
// app.json holds the shared base config; this file only swaps what differs per variant.
const VARIANTS = {
  customer: {
    name: 'Skardu Ride', // launcher label (was 'SkarduRide' up to 2.3.10)
    slug: 'skarduride',
    package: 'com.skarduride.app',
    version: '2.3.12',
    versionCode: 30, // 28 = 2.3.11; 27 = 2.3.10; 26 = 2.3.10-amazon (live on Amazon); 25 = 2.3.9; next GitHub Rider = vc31 (29 left for 2.3.11-amazon)
    assets: './assets',
    splashBg: '#0E7C66',
    iconBg: '#0E7C66',
    scheme: 'skarduride',
    easProjectId: '738601a8-db06-409f-94e4-d2e77375d67d', // EAS project (owner skarduride-team) for Expo push tokens + OTA updates
    updatesChannel: 'rider-production', // OTA channel: `eas update --channel rider-production` (see docs/OTA.md)
  },
  captain: {
    name: 'Skardu Ride Captain', // launcher label (was 'SkarduRide Captain' up to 1.1.11)
    slug: 'skarduride-captain',
    package: 'com.skarduride.captain',
    version: '1.1.13',
    versionCode: 17, // 15 = 1.1.12; 14 = 1.1.11; 13 = 1.1.10-amazon (Captain Amazon build); 12 = 1.1.10; next GitHub Captain = vc18 (16 left for 1.1.12-amazon)
    assets: './assets/captain',
    splashBg: '#0B1F1A',
    iconBg: '#0B1F1A',
    scheme: 'skarduride-captain',
    easProjectId: '198b0be9-5800-4d83-ae80-49a8625ee1ff', // EAS project (owner skarduride-team) for Expo push tokens + OTA updates
    updatesChannel: 'captain-production', // OTA channel: `eas update --channel captain-production` (see docs/OTA.md)
  },
};

// Push notifications: Android needs Firebase. Put the google-services.json from the Firebase console
// (one Firebase project with BOTH packages added) in app/google-services.json, or point GOOGLE_SERVICES_JSON at it.
// Expo push tokens also need an EAS project id: set per variant below (easProjectId), EAS_PROJECT_ID env overrides.
// Without them the build still works; push registration is skipped (graceful no-op).
const fs = require('fs');
const path = require('path');

// Store builds: STORE=amazon (rider + Captain since 22 Dec 2026) -> Amazon Appstore build: no in-app APK updater, no "Download app" APK links,
// no Google sign-in (Fire OS has no Google Play services), no OTA (an OTA from the GitHub build would bring those back).
// Own versionCode above the GitHub line; it is the same package, so it installs over / under it like any update.
const STORES = {
  amazon: { version: '2.3.10-amazon', versionCode: 26 }, // 24 = 2.3.8-amazon (not built); 22 = 2.3.7-amazon (not built); 20 = 2.3.6-amazon; 18 = 2.3.5-amazon, 16 = 2.3.4-amazon, 12 = 2.3.2-amazon (built 17 Dec), 14 = 2.3.3-amazon; GitHub 2.3.3 took 13, 2.3.4 took 15, 2.3.5 took 17, 2.3.6 took 19
};
// Captain app on Amazon Appstore (separate package com.skarduride.captain): same store rules as the rider build.
const CAPTAIN_STORES = {
  amazon: { version: '1.1.10-amazon', versionCode: 13 }, // GitHub Captain 1.1.10 = vc12; next GitHub Captain = vc14
};

module.exports = ({ config }) => {
  const key = process.env.APP_VARIANT === 'captain' ? 'captain' : 'customer';
  const storeTable = key === 'captain' ? CAPTAIN_STORES : STORES;
  const storeKey = storeTable[process.env.STORE] ? process.env.STORE : null;
  const v = { ...VARIANTS[key], ...(storeKey ? storeTable[storeKey] : {}) };
  const a = v.assets;
  const plugins = (config.plugins || []).map(p => {
    if (Array.isArray(p) && p[0] === 'expo-splash-screen') {
      // 23 Dec 2026: the native splash is only the brand colour (transparent image); the JS AnimatedSplash pops the logo in
      // on the same colour right after, so there is no white flash and no logo size jump. Dark mode uses the same colour.
      return ['expo-splash-screen', { ...p[1], image: './assets/splash/blank.png', backgroundColor: v.splashBg, dark: { image: './assets/splash/blank.png', backgroundColor: v.splashBg } }];
    }
    // 19 Dec 2026 (Captain 1.1.7): Online captains keep sending their location with the app closed (src/bgLocation):
    // background location ("Allow all the time") + a location foreground service, Captain app only. The rider app keeps
    // foreground-only location.
    if (key === 'captain' && Array.isArray(p) && p[0] === 'expo-location') {
      return ['expo-location', { ...p[1],
        locationAlwaysAndWhenInUsePermission: 'Skardu Ride Captain aap ki location riders ko dikhane ke liye istemal karta hai jab aap Online hon, app band ho tab bhi.',
        isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true }];
    }
    return p;
  });
  const gsPath = process.env.GOOGLE_SERVICES_JSON || './google-services.json';
  const hasFirebase = fs.existsSync(path.resolve(__dirname, gsPath));
  const easProjectId = process.env.EAS_PROJECT_ID || v.easProjectId || undefined;
  const otaOn = !!easProjectId && !storeKey; // store builds update through their store only // per app: rider and Captain are separate EAS projects
  plugins.push(['expo-notifications', { icon: `${a}/android-icon-monochrome.png`, color: v.iconBg === '#0B1F1A' ? '#F5A524' : v.iconBg, defaultChannel: 'rides' }]);
  return {
    ...config,
    name: v.name,
    slug: v.slug,
    scheme: v.scheme,
    owner: 'skarduride-team',
    version: v.version,
    icon: `${a}/icon.png`,
    userInterfaceStyle: 'automatic', // lets the app follow the phone's Dark/Light setting ("System" theme)
    ios: { ...config.ios, bundleIdentifier: v.package },
    android: {
      ...config.android,
      // In-app APK updater needs REQUEST_INSTALL_PACKAGES (app.json); store builds update through their store, so it is removed there.
      // Captain 1.1.7: "Allow SkarduRide Captain to always run in background?" dialog (battery optimisation), sideloaded APK only.
      ...(key === 'captain' ? { permissions: [...(config.android?.permissions || []), 'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'] } : {}),
      ...(storeKey ? { blockedPermissions: [...(config.android?.blockedPermissions || []), 'android.permission.REQUEST_INSTALL_PACKAGES'] } : {}),
      package: v.package,
      versionCode: v.versionCode,
      ...(hasFirebase ? { googleServicesFile: gsPath } : {}),
      adaptiveIcon: {
        backgroundColor: v.iconBg,
        foregroundImage: `${a}/android-icon-foreground.png`,
        backgroundImage: `${a}/android-icon-background.png`,
        monochromeImage: `${a}/android-icon-monochrome.png`,
      },
    },
    web: { ...config.web, favicon: `${a}/favicon.png`, name: v.name },
    // OTA updates (expo-updates): each app has its own EAS project AND its own channel, so an update
    // published for the rider app can never reach the Captain app (and vice versa).
    // runtimeVersion = app version: an OTA only reaches APKs with the same versionName (2.3.1 / 1.1.1 ...).
    // ON_LOAD + fallbackToCacheTimeout 0: the app opens instantly from what it has; a new update is
    // downloaded in the background and applied on the next launch. See docs/OTA.md.
    ...(otaOn ? {
      runtimeVersion: { policy: 'appVersion' },
      updates: {
        enabled: true,
        url: `https://u.expo.dev/${easProjectId}`,
        checkAutomatically: 'ON_LOAD',
        fallbackToCacheTimeout: 0,
        requestHeaders: { 'expo-channel-name': v.updatesChannel },
      },
    } : { updates: { enabled: false } }),
    plugins,
    extra: { ...config.extra, variant: key, store: storeKey || undefined, pushReady: hasFirebase && !!easProjectId, ...(easProjectId ? { eas: { projectId: easProjectId } } : {}) },
  };
};
