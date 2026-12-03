import { create as createLoop } from '@typegpu/kit/frames';
import type { DecodedImage } from '@typegpu/kit/images';
import { offscreenSurface, recordingRoot } from '@typegpu/kit/testing';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { d, type TgpuRoot } from 'typegpu';
import { expect, it, vi } from 'vitest';
import * as effects from '../src/effects';
import * as card from '../src/kit';
import { createScene } from '../src/scene';

const texture = (root: TgpuRoot) =>
  root
    .createTexture({ size: [8, 12], format: 'rgba8unorm', mipLevelCount: 4 })
    .$usage('sampled');

const looks = [
  ['glare', {}],
  [
    'every',
    {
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
    },
  ],
] satisfies [string, effects.EffectsOptions][];

function createTestCard(
  root: TgpuRoot,
  format: GPUTextureFormat,
  look: effects.EffectsOptions
) {
  const image = texture(root);
  const mask = look.effects?.some(({ name }) => name === 'reverseHolo')
    ? texture(root)
    : undefined;
  const { finish } = effects.create(root, image, { ...look, mask });
  return {
    shine: card.create(root, { format, finish }),
    destroy() {
      image.destroy();
      mask?.destroy();
    },
  };
}

it.each(looks)(
  '%s: one pipeline, and a steady frame records one draw and creates nothing',
  async (name, look) => {
    const { root, log } = recordingRoot();
    const surface = offscreenSurface(root, {
      width: 64,
      height: 96,
      format: 'bgra8unorm',
    });
    const { shine, destroy } = createTestCard(root, surface.format, look);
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

    const wgsl = log.shaders.join('\n');
    const out = process.env.SHINE_WGSL;
    if (out) writeFileSync(`${out}/${name}.wgsl`, wgsl);

    if (name === 'glare') {
      expect(wgsl).toMatch(
        /struct (\w+)\s*\{\s*(?:@align\(\d+\)\s*)?glare:[\s\S]*?var<uniform>\s+\w+:\s*\1;/
      );
      expect(wgsl).not.toContain('var<storage');
    } else {
      const reverseHolo = wgsl.match(/fn reverseHolo\b[^}]*}/)?.[0];
      expect(reverseHolo).toMatch(/return mix\([^;]+,\s*saturate\(amount\)\);/);
    }

    destroy();
    surface.destroy();
    expect(log.alive({ uniforms: false })).toEqual([]);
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

const hasNaga = spawnSync('naga', ['--version']).status === 0;

it.skipIf(!hasNaga).each(looks)('%s WGSL passes Naga', async (name, look) => {
  const { root, log } = recordingRoot();
  const { shine, destroy } = createTestCard(root, 'bgra8unorm', look);
  await shine.initAsync();
  destroy();

  const result = spawnSync('naga', ['--stdin-file-path', `${name}.wgsl`], {
    input: log.shaders.join('\n'),
    encoding: 'utf8',
  });
  expect(result.status, result.error?.message ?? result.stderr).toBe(0);
});

it('the scene reads its light and updates settings without allocating', async () => {
  const { root, log } = recordingRoot();
  const surface = offscreenSurface(root, {
    width: 64,
    height: 96,
    format: 'bgra8unorm',
  });
  const baseline = log.alive({ uniforms: false });
  const createTexture = vi.spyOn(root.device, 'createTexture');
  const picture: DecodedImage = {
    width: 4,
    height: 4,
    pixels: new Uint8Array(64),
  };
  const light = {
    read: vi.fn((into: { x: number; y: number }) => {
      into.x = 0.25;
      into.y = -0.5;
    }),
  };
  const list = [{ name: 'reverseHolo' }] satisfies effects.Effect[];
  const scene = await createScene(root, surface, {
    image: picture,
    mask: picture,
    look: { effects: list },
    light,
    settings: { card: card.defaults(), effects: effects.settingsOf(list) },
  });
  expect(
    createTexture.mock.calls.map(([descriptor]) => descriptor.mipLevelCount)
  ).toEqual([3, 1]);

  const loop = createLoop(root, scene.frame);
  loop.run(0);
  const counts = log.counts();
  log.events.length = 0;

  loop.run(1 / 60);
  expect(light.read).toHaveBeenCalledTimes(2);
  expect(light.read).toHaveBeenLastCalledWith({ x: 0.25, y: -0.5 });
  expect(log.events).toEqual(['begin-render', 'draw', 'end-render', 'submit']);
  expect(log.counts()).toEqual(counts);

  log.writes.length = 0;
  scene.update({
    card: { lean: 12, perspective: 3 },
    effects: effects.settingsOf([
      { name: 'reverseHolo', options: { redChannel: 0.5 } },
    ]),
  });
  expect(log.writes.map(({ size }) => size)).toEqual([
    d.sizeOf(card.Settings),
    d.sizeOf(effects.Settings),
  ]);
  expect(log.counts()).toEqual(counts);

  scene.destroy();
  expect(log.alive({ uniforms: false })).toEqual(baseline);
  surface.destroy();
});

it('card fit is symmetric and handles nonpositive perspective', () => {
  expect(card.fit(0, 2)).toBe(1);
  expect(card.fit(-12, 2)).toBe(card.fit(12, 2));
  for (const perspective of [0, -2]) {
    const fit = card.fit(12, perspective);
    expect(Number.isFinite(fit)).toBe(true);
    expect(fit).toBeGreaterThan(0);
    expect(fit).toBeLessThanOrEqual(1);
  }
});

it.each([undefined, false] as const)(
  'card forwards pipeline options with blend %s and fills partial settings',
  async (blend) => {
    const { root, log } = recordingRoot();
    const pipeline = vi.spyOn(root.device, 'createRenderPipelineAsync');
    const { finish } = effects.create(root, texture(root));
    const depthStencil: GPUDepthStencilState = {
      format: 'depth24plus',
      depthWriteEnabled: true,
      depthCompare: 'less',
    };
    const multisample = { count: 4 };
    const shine = card.create(root, {
      format: 'bgra8unorm',
      finish,
      settings: { lean: 12 },
      blend,
      depthStencil,
      multisample,
    });
    await shine.initAsync();
    expect(log.pipelines).toBe(1);
    const descriptor = pipeline.mock.lastCall?.[0];
    const [target] = [...(descriptor?.fragment?.targets ?? [])];
    const sourceOver = {
      srcFactor: 'one',
      dstFactor: 'one-minus-src-alpha',
      operation: 'add',
    };
    expect(target?.format).toBe('bgra8unorm');
    expect(target?.blend).toEqual(
      blend === false ? undefined : { color: sourceOver, alpha: sourceOver }
    );
    expect(descriptor?.depthStencil).toEqual(depthStencil);
    expect(descriptor?.multisample).toEqual(multisample);
    await expect(shine.settings.read()).resolves.toEqual({
      lean: 12,
      perspective: 2,
    });
  }
);

it('effect options merge in order and accept legacy glareColor values', () => {
  const settings = effects.settingsOf([
    {
      name: 'glare',
      options: {
        glowPower: 0.75,
        lightIntensity: 2,
        glareColor: { hueBlendPower: 0.6, hueShiftAngleMin: -45 },
      },
    },
    { name: 'glareFlare', options: { rayCount: 6 } },
    { name: 'glareFlareParabolic', options: { rayCount: 8, falloff: 5 } },
    {
      name: 'reverseHolo',
      options: {
        redChannel: 0.5,
        lightIntensity: 3,
        hueBlendPower: 0.9,
        glareColor: { hueBlendPower: 0.4 },
      },
    },
  ]);
  const defaults = effects.defaults();
  expect(settings.glare).toEqual({
    ...defaults.glare,
    glowPower: 0.75,
    lightIntensity: 3,
    hueBlendPower: 0.4,
    hueShiftAngleMin: -45,
  });
  expect(settings.flare).toEqual({
    ...defaults.flare,
    rayCount: 8,
    falloff: 5,
  });
  expect(settings.reverseHolo).toEqual({
    ...defaults.reverseHolo,
    redChannel: 0.5,
  });
});

it('highlight colors stay in RGB mode when hueMin is undefined', () => {
  const baseColor = [200, 110, 70] as const;
  const { highlights } = effects.settingsOf(
    [],
    [{ baseColor }, { hueMin: undefined, baseColor }]
  );
  const rgb = { hsl: 0, baseColor: d.vec3f(200 / 255, 110 / 255, 70 / 255) };
  expect(highlights.slice(0, 2)).toMatchObject([rgb, rgb]);
});

it.each([
  [330, 15, 330, 45],
  [0, 360, 0, 360],
  [100, 100, 100, 0],
  [-30, 30, 330, 60],
  [370, 400, 10, 30],
])(
  'HSL highlight %s..%s starts at %s and spans %s degrees',
  (hueMin, hueMax, hueStart, hueRange) => {
    const { highlights } = effects.settingsOf([], [{ hueMin, hueMax }]);
    expect(highlights[0]).toMatchObject({ hsl: 1, hueStart, hueRange });
  }
);

it('highlights cap at eight and support exclusion and debug mode', () => {
  const colors = Array.from({ length: 10 }, (_, hueMin) => ({
    hueMin,
    debugMode: hueMin === 1,
  }));
  const settings = effects.settingsOf([], colors, false);
  expect(settings.highlightCount).toBe(8);
  expect(settings.highlights.map(({ hueStart }) => hueStart)).toEqual([
    0, 1, 2, 3, 4, 5, 6, 7,
  ]);
  expect(settings.highlightInclusive).toBe(0);
  expect(settings.highlightDebug).toBe(1);
});

it('createHighlightColor makes a hue range around the given RGB color', () => {
  expect(effects.createHighlightColor([255, 0, 0])).toEqual({
    hueMin: 345,
    hueMax: 15,
  });
  expect(effects.createHighlightColor([0, 255, 0], 25)).toEqual({
    hueMin: 95,
    hueMax: 145,
  });
});
