import { create as createLoop } from '@typegpu/kit/frames';
import { offscreenSurface, recordingRoot } from '@typegpu/kit/testing';
import { writeFileSync } from 'node:fs';
import type { TgpuRoot } from 'typegpu';
import { expect, it } from 'vitest';
import * as effects from '../src/effects';
import * as card from '../src/kit';

const texture = (root: TgpuRoot) =>
  root
    .createTexture({ size: [8, 12], format: 'rgba8unorm', mipLevelCount: 4 })
    .$usage('sampled');

const finishes = {
  glare: (root: TgpuRoot) => effects.create(root, texture(root)).finish,
  every: (root: TgpuRoot) =>
    effects.create(root, texture(root), {
      effects: [
        { name: 'glare' },
        { name: 'glareFlare' },
        { name: 'glareFlareParabolic' },
        { name: 'doubleHolo' },
        { name: 'reverseHolo' },
      ],
      highlightColors: [
        { hueMin: 180, hueMax: 290 },
        { baseColor: [200, 110, 70] },
      ],
      mask: texture(root),
    }).finish,
};

it.each(Object.entries(finishes))(
  '%s: one pipeline, and a steady frame records one draw and creates nothing',
  async (name, finishOf) => {
    const { root, log } = recordingRoot();
    const surface = offscreenSurface(root, {
      width: 64,
      height: 96,
      format: 'bgra8unorm',
    });
    const shine = card.create(root, {
      format: surface.format,
      finish: finishOf(root),
    });
    await shine.initAsync();
    expect(log.pipelines).toBe(1);

    const loop = createLoop(root, (frame) => {
      shine.tilt.write([0.3, -0.2]);
      const pass = frame.encoder.beginRenderPass({
        colorAttachments: {
          view: surface.view(frame),
          clearValue: [0, 0, 0, 0],
        },
      });
      shine.draw(pass);
      pass.end();
    });
    loop.run(0);
    const counts = log.counts();
    log.events.length = 0;

    loop.run(1 / 60);
    expect(log.events).toEqual([
      'begin-render',
      'draw',
      'end-render',
      'submit',
    ]);
    expect(log.counts()).toEqual(counts);

    const out = process.env.SHINE_WGSL;
    if (out) writeFileSync(`${out}/${name}.wgsl`, log.shaders.join('\n'));
  }
);

it('a shader holds only the listed effects', async () => {
  const { root, log } = recordingRoot();
  const finish = effects.create(root, texture(root), {
    effects: [{ name: 'glare' }],
  }).finish;
  await card.create(root, { format: 'bgra8unorm', finish }).initAsync();
  expect(log.shaders.join()).not.toMatch(
    /fn (flare|bands|reverseHolo|excluded)\b/
  );
});
