import { registerRootComponent } from 'expo';

import App from './App';
import { defineCaptainLocationTask } from './src/bgLocation/backgroundLocation';

// Captain 1.1.7: background location task must exist before Android starts it headless (app swiped away). No-op elsewhere.
defineCaptainLocationTask();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
