const path = require('path');
const { getConfig } = require('react-native-builder-bob/babel-config');
const pkg = require('../package.json');

const root = path.resolve(__dirname, '..');

// Bundle Mode, so a card can draw on a worker or the UI runtime
const worklets = {
  bundleMode: true,
  strictGlobal: true,
  importForwarding: {
    moduleNames: [
      'typegpu',
      '@typegpu/noise',
      '@typegpu/color',
      '@typegpu/kit',
    ],
    relativePaths: ['@typegpu/kit', 'react-native-shine/src/hosts.ts'],
  },
};

module.exports = function (api) {
  api.cache(true);

  return getConfig(
    {
      presets: [['babel-preset-expo', { worklets: false, reanimated: false }]],
      plugins: [
        'unplugin-typegpu/babel',
        ['react-native-worklets/plugin', worklets],
      ],
    },
    { root, pkg }
  );
};
