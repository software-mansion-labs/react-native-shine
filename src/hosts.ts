// Worklets that take the scene off the JS runtime. Worklets loads `./scene` again on the runtime
// they run on, when the app forwards this file's imports (see USAGE.md).

import { createScene, type Settings } from './scene';

export const shineScene: typeof createScene = (root, surface, options) => {
  'worklet';
  return createScene(root, surface, options);
};

export const update = (
  { scene }: { scene: { update(next: Settings): void } },
  next: Settings
) => {
  'worklet';
  scene.update(next);
};
