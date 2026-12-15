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
    version: '2.2.0',
    versionCode: 8,
    assets: './assets',
    splashBg: '#0E7C66',
    iconBg: '#0E7C66',
    scheme: 'skarduride',
  },
  captain: {
    name: 'SkarduRide Captain',
    slug: 'skarduride-captain',
    package: 'com.skarduride.captain',
    version: '1.0.0',
    versionCode: 1,
    assets: './assets/captain',
    splashBg: '#0B1F1A',
    iconBg: '#0B1F1A',
    scheme: 'skarduride-captain',
  },
};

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
  return {
    ...config,
    name: v.name,
    slug: v.slug,
    scheme: v.scheme,
    version: v.version,
    icon: `${a}/icon.png`,
    userInterfaceStyle: 'automatic', // lets the app follow the phone's Dark/Light setting ("System" theme)
    ios: { ...config.ios, bundleIdentifier: v.package },
    android: {
      ...config.android,
      package: v.package,
      versionCode: v.versionCode,
      adaptiveIcon: {
        backgroundColor: v.iconBg,
        foregroundImage: `${a}/android-icon-foreground.png`,
        backgroundImage: `${a}/android-icon-background.png`,
        monochromeImage: `${a}/android-icon-monochrome.png`,
      },
    },
    web: { ...config.web, favicon: `${a}/favicon.png`, name: v.name },
    plugins,
    extra: { ...config.extra, variant: key },
  };
};
