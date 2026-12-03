// The card: a finish drawn on a quad that leans toward the light, in perspective.
// A TypeGPU Kit module: it borrows the root, records into the caller's render pass, never submits.

import { compile } from '@typegpu/kit/pipelines';
import {
  d,
  std,
  tgpu,
  type SampledFlag,
  type TgpuRenderCommands,
  type TgpuRoot,
  type TgpuTexture,
} from 'typegpu';

/** A sampled 2D texture with float texels, such as one from `images.create`. */
export type Image = TgpuTexture<{
  size: readonly number[];
  format: GPUTextureFormat;
}> &
  SampledFlag;

/**
 * How the card looks at `uv`, 0 to 1 from the top left, with the light at `light`, -1 to 1 across
 * and down: sRGB with premultiplied alpha. `effects.create` in `react-native-shine/effects` makes one.
 */
export type Finish = (uv: d.v2f, light: d.v2f) => d.v4f;

export const Settings = d.struct({
  /** Degrees the card turns at full tilt, toward the light. 0 keeps it flat. */
  lean: d.f32,
  /** The eye's distance from the card, in half its size. Smaller is stronger perspective. */
  perspective: d.f32,
});

export type SettingsValues = d.Infer<typeof Settings>;

export const defaults = (): SettingsValues => ({ lean: 0, perspective: 2 });

export interface CardOptions {
  /** The format of the target `draw` records into. */
  readonly format: GPUTextureFormat;
  readonly finish: Finish;
  /** Starting settings, merged with `defaults()`. */
  readonly settings?: Partial<SettingsValues>;
  /** Defaults to premultiplied source-over. Pass `false` to disable blending. */
  readonly blend?: GPUBlendState | false;
  readonly depthStencil?: GPUDepthStencilState;
  readonly multisample?: GPUMultisampleState;
}

const sourceOver: GPUBlendComponent = {
  srcFactor: 'one',
  dstFactor: 'one-minus-src-alpha',
  operation: 'add',
};

/** How far a card leaning `lean` degrees shrinks to stay inside its target, 0 to 1. */
export const fit = (lean: number, perspective: number) => {
  'use gpu';
  return (
    1 /
    (1 + (2 * std.abs(std.sin(std.radians(lean)))) / std.max(perspective, 1e-4))
  );
};

/** Draws a card. Write `tilt` each frame, the light from -1 to 1 across and down. */
export function create(root: TgpuRoot, options: CardOptions) {
  const { finish, settings: initial = {} } = options;
  const { lean, perspective } = defaults();
  const settings = root.createUniform(Settings, {
    lean: initial.lean ?? lean,
    perspective: initial.perspective ?? perspective,
  });
  const tilt = root.createUniform(d.vec2f);

  /** The card's corners, turned by the tilt and seen in perspective. */
  const vertex = tgpu.vertexFn({
    in: { vertexIndex: d.builtin.vertexIndex },
    out: { pos: d.builtin.position, uv: d.vec2f },
  })(({ vertexIndex }) => {
    'use gpu';
    const s = settings.$;
    const uv = d.vec2f(d.f32(vertexIndex & 1), d.f32(vertexIndex >>> 1));
    const corner = (uv * 2 - 1) * fit(s.lean, s.perspective);
    // Turned about the vertical axis by the tilt across, then about the horizontal one by the tilt
    // down, in a frame with y down and z toward the eye
    const turn = std.radians(s.lean) * d.vec2f(tilt.$.x, -tilt.$.y);
    const near = -corner.x * std.sin(turn.x);
    const y = corner.y * std.cos(turn.y) - near * std.sin(turn.y);
    const z = corner.y * std.sin(turn.y) + near * std.cos(turn.y);
    const x = corner.x * std.cos(turn.x);
    return { pos: d.vec4f(x, -y, 0, 1 - z / std.max(s.perspective, 1e-4)), uv };
  });

  const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })(({
    uv,
  }) => {
    'use gpu';
    return finish(uv, tilt.$);
  });

  const blend = options.blend ?? { color: sourceOver, alpha: sourceOver };
  const pipeline = root.createRenderPipeline({
    vertex,
    fragment,
    targets: { format: options.format, blend: blend || undefined },
    primitive: { topology: 'triangle-strip' },
    depthStencil: options.depthStencil,
    multisample: options.multisample,
  });

  return {
    settings,
    tilt,
    initAsync: () => compile([pipeline]),
    /** Draws the card over the pass's target, leaning with the tilt as `settings.lean` says. */
    draw(pass: TgpuRenderCommands) {
      pass.setPipeline(pipeline);
      pass.draw(4);
    },
  };
}

export type Card = ReturnType<typeof create>;
