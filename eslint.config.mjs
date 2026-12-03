import { fixupConfigRules } from '@eslint/compat';
import reactNative from '@react-native/eslint-config/flat';
import prettier from 'eslint-plugin-prettier/recommended';
import { defineConfig } from 'eslint/config';

export default defineConfig([
  // React Native's Flow plugin predates ESLint 9's rule API
  fixupConfigRules(reactNative),
  prettier,
  {
    rules: {
      // Shaders index vertices and texels with bit operations
      'no-bitwise': 'off',
    },
  },
  { ignores: ['node_modules/', 'lib/', 'example/dist/'] },
]);
