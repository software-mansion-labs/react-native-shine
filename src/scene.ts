// The component's scene: the card with the effects' finish. It imports no React Native, so a
// worker or the UI runtime can load it.

import type { Frame, Surface } from '@typegpu/kit';
import * as images from '@typegpu/kit/images';
import type { TgpuRoot } from 'typegpu';
import * as effects from './effects';
import * as card from './kit';

export interface Settings {
  effects: effects.SettingsValues;
  card: card.SettingsValues;
}

export interface SceneOptions {
  /** Decoded on the JS runtime, which alone can decode files. */
  image: images.Picture;
  mask?: images.Picture;
  look: Omit<effects.EffectsOptions, 'mask'>;
  settings: Settings;
  /** The light, -1 to 1 across and down, from any runtime. */
  light: { read(into: { x: number; y: number }): unknown };
}

export async function createScene(
  root: TgpuRoot,
  surface: Surface,
  options: SceneOptions
) {
  const { settings, light } = options;
  const image = images.create(root, options.image, { color: 'linear' });
  let mask: images.Texture | undefined;
  const destroy = () => {
    image.destroy();
    mask?.destroy();
  };

  try {
    mask =
      options.mask &&
      images.create(root, options.mask, { color: 'linear', mips: false });
    const look = effects.create(root, image, { ...options.look, mask });
    const shine = card.create(root, {
      format: surface.format,
      finish: look.finish,
      settings: settings.card,
    });
    await shine.initAsync();

    const here = { x: 0, y: 0 };
    return {
      update(next: Settings) {
        shine.settings.write(next.card);
        look.settings.write(next.effects);
      },
      frame(frame: Frame) {
        light.read(here);
        shine.tilt.write([here.x, here.y]);
        const pass = frame.encoder.beginRenderPass({
          colorAttachments: { view: surface.view(frame) },
        });
        shine.draw(pass);
        pass.end();
      },
      destroy,
    };
  } catch (thrown) {
    destroy();
    throw thrown;
  }
}
