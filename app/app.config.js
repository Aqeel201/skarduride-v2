// One codebase, two Android apps (Expo "app variants").
//   APP_VARIANT unset / "customer" -> SkarduRide          (com.skarduride.app, updates over v2.1.x)
//   APP_VARIANT=captain            -> SkarduRide Captain  (com.skarduride.captain, separate install)
// Both talk to the same backend and use the same login (phone OTP / Google).
// app.json holds the shared base config; this file only swaps what differs per variant.
const VARIANTS = {
  customer: {
    name: 'SkarduRide',
    slug: 'skarduride',
    package: 'com.skarduride.app',
    version: '2.3.0',
    versionCode: 9,
    assets: './assets',
    splashBg: '#0E7C66',
    iconBg: '#0E7C66',
    scheme: 'skarduride',
    easProjectId: '738601a8-db06-409f-94e4-d2e77375d67d', // EAS project (owner skarduride-team) for Expo push tokens
  },
  captain: {
    name: 'SkarduRide Captain',
    slug: 'skarduride-captain',
    package: 'com.skarduride.captain',
    version: '1.1.0',
    versionCode: 2,
    assets: './assets/captain',
    splashBg: '#0B1F1A',
    iconBg: '#0B1F1A',
    scheme: 'skarduride-captain',
    easProjectId: '198b0be9-5800-4d83-ae80-49a8625ee1ff', // EAS project (owner skarduride-team) for Expo push tokens
  },
};

// Push notifications: Android needs Firebase. Put the google-services.json from the Firebase console
// (one Firebase project with BOTH packages added) in app/google-services.json, or point GOOGLE_SERVICES_JSON at it.
// Expo push tokens also need an EAS project id: set per variant below (easProjectId), EAS_PROJECT_ID env overrides.
// Without them the build still works; push registration is skipped (graceful no-op).
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const key = process.env.APP_VARIANT === 'captain' ? 'captain' : 'customer';
  const v = VARIANTS[key];
  const a = v.assets;
  const plugins = (config.plugins || []).map(p => {
    if (Array.isArray(p) && p[0] === 'expo-splash-screen') {
      return ['expo-splash-screen', { ...p[1], image: `${a}/splash-icon.png`, backgroundColor: v.splashBg, dark: { image: `${a}/splash-icon.png`, backgroundColor: '#0B1F1A' } }];
    }
    return p;
  });
  const gsPath = process.env.GOOGLE_SERVICES_JSON || './google-services.json';
  const hasFirebase = fs.existsSync(path.resolve(__dirname, gsPath));
  const easProjectId = process.env.EAS_PROJECT_ID || v.easProjectId || undefined; // per app: rider and Captain are separate EAS projects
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
    plugins,
    extra: { ...config.extra, variant: key, pushReady: hasFirebase && !!easProjectId, ...(easProjectId ? { eas: { projectId: easProjectId } } : {}) },
  };
};
