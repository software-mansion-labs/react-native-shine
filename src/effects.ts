// Effects: a glare, lens flares, holo bands and a reverse holo over an image, with highlight
// colours that keep or drop them. They draw in the order the list gives, each over the last, and
// the shader holds only the listed ones.
// A TypeGPU Kit module that makes a finish for the card in `react-native-shine/kit`.

import { hsvToRgb, rgbToHsv } from '@typegpu/color';
import { randf } from '@typegpu/noise';
import { d, std, tgpu, type TgpuRoot } from 'typegpu';
import type { Image } from './kit';

export const MAX_HIGHLIGHTS = 8;

/** A glow around the light that brightens and hue-shifts the image under it. */
export const Glare = d.struct({
  /** How sharply the glow falls off. Higher is softer and wider. */
  glowPower: d.f32,
  /** How far the glow reaches. */
  glareIntensity: d.f32,
  /** How bright the glow is. */
  lightIntensity: d.f32,
  /** How strongly the glow's hue shift shows. */
  hueBlendPower: d.f32,
  /** Degrees the hue shifts at the glow's edge, and at its centre. */
  hueShiftAngleMin: d.f32,
  hueShiftAngleMax: d.f32,
  /** Mip level the glow reads its colours from, 0 for the sharp image. */
  blur: d.f32,
});

/** A lens flare of a spot, rings and rays, which lightens the image under it. */
export const Flare = d.struct({
  flareIntensity: d.f32,
  spotIntensity: d.f32,
  ringIntensity: d.f32,
  rayIntensity: d.f32,
  falloff: d.f32,
  rayCount: d.f32,
});

/** Rainbow bands across the image that slide as the light moves. */
export const Holo = d.struct({
  /** Degrees the bands run across, clockwise from vertical. */
  directionDegree: d.f32,
  /** Moves the bands along, in band spacings. */
  shift: d.f32,
  /** How far the bands slide with the light. */
  rotationShiftPower: d.f32,
  /** A band's width, in band spacings. */
  holoSize: d.f32,
  /** How many bands cross the image. */
  holoMultiplier: d.f32,
  /** A band's soft edge, in band widths. */
  holoEaseSize: d.f32,
  /** How much of the image shows through a band, 0 to 1. */
  holoVisibility: d.f32,
  holoSaturation: d.f32,
});

/** A sparkle near the light where the mask's chosen channels are low. */
export const ReverseHolo = d.struct({
  redChannel: d.f32,
  greenChannel: d.f32,
  blueChannel: d.f32,
});

/** Colours that keep the effects, by RGB tolerance or by hue, saturation and lightness. */
export const Highlight = d.struct({
  baseColor: d.vec3f,
  lower: d.vec3f,
  upper: d.vec3f,
  /** 1: by hue, saturation and lightness. 0: by `baseColor` within `lower` and `upper`. */
  hsl: d.u32,
  /** Degrees. */
  hueStart: d.f32,
  hueRange: d.f32,
  /** The lowest saturation and lightness, and the highest. */
  minLimits: d.vec2f,
  maxLimits: d.vec2f,
});

export const Settings = d.struct({
  glare: d.align(16, Glare),
  flare: d.align(16, Flare),
  holo: d.align(16, Holo),
  reverseHolo: d.align(16, ReverseHolo),
  highlights: d.arrayOf(Highlight, MAX_HIGHLIGHTS),
  highlightCount: d.u32,
  /** 1: effects only on highlighted colours. 0: effects everywhere but on them. */
  highlightInclusive: d.u32,
  /** 1 paints the colours left without effects red. */
  highlightDebug: d.u32,
});

export type SettingsValues = d.Infer<typeof Settings>;

export const defaults = (): SettingsValues => ({
  glare: {
    glowPower: 0.5,
    glareIntensity: 0.4,
    lightIntensity: 1.1,
    hueBlendPower: 1,
    hueShiftAngleMin: -30,
    hueShiftAngleMax: 30,
    blur: 0,
  },
  flare: {
    flareIntensity: 0.7,
    spotIntensity: 0.7,
    ringIntensity: 0.1,
    rayIntensity: 0.8,
    falloff: 8,
    rayCount: 4,
  },
  holo: {
    directionDegree: 45,
    shift: 0.1,
    rotationShiftPower: 0.6,
    holoSize: 0.12,
    holoMultiplier: 2.5,
    holoEaseSize: 0.2,
    holoVisibility: 0.88,
    holoSaturation: 0.5,
  },
  reverseHolo: { redChannel: 1, greenChannel: 0, blueChannel: 0 },
  highlights: Array.from({ length: MAX_HIGHLIGHTS }, () => Highlight()),
  highlightCount: 0,
  highlightInclusive: 1,
  highlightDebug: 0,
});

export interface EffectsOptions {
  /** The effects, drawn in order, and their starting options. Default `[{ name: 'glare' }]`. */
  readonly effects?: readonly Effect[];
  /** Colours that keep the effects, or lose them when `inclusive` is false. */
  readonly highlightColors?: readonly ColorMask[];
  /** True: effects only on the highlight colours. False: everywhere but on them. Default true. */
  readonly inclusive?: boolean;
  /** The image the reverse holo reads its channels from, read as data. Default the image. */
  readonly mask?: Image;
}

/** Where an effect draws. */
const Point = d.struct({
  /** 0 to 1 from the top left, to sample the image at. */
  uv: d.vec2f,
  /** -1 to 1 across and down, as the light is. */
  at: d.vec2f,
  light: d.vec2f,
  /** The image's own colour here, as stored. */
  base: d.vec3f,
});

/** An effect: the next colour from the colour so far. */
type Step = (color: d.v3f, p: d.Infer<typeof Point>) => d.v3f;

const unchanged: Step = (color) => {
  'use gpu';
  return d.vec3f(color);
};

/** `steps` one after another, as one step. */
const chain = (steps: readonly Step[]): Step => {
  const [first = unchanged, ...rest] = steps;
  return rest.reduce((previous, step) => {
    const chained: Step = (color, p) => {
      'use gpu';
      return step(previous(color, p), p);
    };
    return chained;
  }, first);
};

const overlay = (base: d.v3f, top: d.v3f) => {
  'use gpu';
  const multiplied = base * top * 2;
  const screened = 1 - (1 - base) * (1 - top) * 2;
  return std.select(screened, multiplied, std.lt(base, d.vec3f(0.5)));
};

const hueShift = (rgb: d.v3f, degrees: number) => {
  'use gpu';
  const hsv = rgbToHsv(rgb);
  return hsvToRgb(d.vec3f(std.fract(hsv.x + degrees / 360), hsv.yz));
};

/** Hue in degrees, saturation and lightness. */
const rgbToHsl = (rgb: d.v3f) => {
  'use gpu';
  const hsv = rgbToHsv(rgb);
  const l = hsv.z * (1 - hsv.y / 2);
  const s = std.select((hsv.z - l) / std.min(l, 1 - l), 0, l <= 0 || l >= 1);
  return d.vec3f(hsv.x * 360, s, l);
};

const hslToRgb = (hsl: d.v3f) => {
  'use gpu';
  const v = hsl.z + hsl.y * std.min(hsl.z, 1 - hsl.z);
  const s = std.select(2 * (1 - hsl.z / v), 0, v <= 0);
  return hsvToRgb(d.vec3f(hsl.x / 360, s, v));
};

/**
 * The effects' finish over `image`, created with `color: 'linear'`: the effects work on the sRGB
 * values as stored. Which effects draw, and whether highlight colours apply, is fixed here; write
 * `settings` from `settingsOf` to change their options and colours.
 */
export function create(
  root: TgpuRoot,
  image: Image,
  options: EffectsOptions = {}
) {
  const { effects = glareOnly, highlightColors = [], inclusive } = options;
  const settings = root.createUniform(
    Settings,
    settingsOf(effects, highlightColors, inclusive)
  );
  const view = image.createView(d.texture2d(d.f32));
  const maskView = (options.mask ?? image).createView(d.texture2d(d.f32));
  const sampler = root.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  });

  /** How strongly the light reaches the point. */
  const reach = (p: d.Infer<typeof Point>) => {
    'use gpu';
    const intensity = std.max(settings.$.glare.glareIntensity, 0);
    return std.exp(-std.distance(p.light, p.at)) * (1 + intensity);
  };

  /** The glow for a `reach`, 0 to 1, shaped by `glowPower`. */
  const glow = (reached: number) => {
    'use gpu';
    const power = std.clamp(settings.$.glare.glowPower, 0.05, 64);
    return std.pow(std.smoothstep(0, 1, reached), 1 / power);
  };

  /** `color` blended toward `source`, hue-shifted by the glare's angles for a glow of `amount`. */
  const shifted = (color: d.v3f, source: d.v3f, amount: number) => {
    'use gpu';
    const g = settings.$.glare;
    const angle = std.mix(
      g.hueShiftAngleMin,
      g.hueShiftAngleMax,
      std.saturate(amount)
    );
    const blend = std.saturate(g.hueBlendPower * 0.2 * amount);
    return std.mix(color, hueShift(source, angle), blend);
  };

  /**
   * The image at mip `level`. Past the sharp image it takes a tent of taps a texel apart at that
   * level, so the coarse mip stays smooth instead of blocky when stretched.
   */
  const blurred = (p: d.Infer<typeof Point>, level: number) => {
    'use gpu';
    const mip = std.min(level, d.f32(std.textureNumLevels(view.$) - d.u32(1)));
    if (mip <= 0) return d.vec3f(p.base);
    const texel = std.exp2(mip) / d.vec2f(std.textureDimensions(view.$));
    let sum = d.vec3f();
    for (const y of tgpu.unroll([-1, 0, 1])) {
      for (const x of tgpu.unroll([-1, 0, 1])) {
        const at = p.uv + d.vec2f(x, y) * texel;
        const weight = d.f32((2 - Math.abs(x)) * (2 - Math.abs(y)));
        sum += std.textureSampleLevel(view.$, sampler.$, at, mip).xyz * weight;
      }
    }
    return sum / 16;
  };

  /** Brightens and hue-shifts the colour around the light. */
  const glare: Step = (color, p) => {
    'use gpu';
    const g = settings.$.glare;
    const amount = glow(reach(p));

    // Under the glow, colours run toward full brightness before they shift
    const source = blurred(p, g.blur);
    const peak = std.max(std.max(source.x, source.y), source.z);
    const vivid = std.mix(
      source,
      source / std.max(peak, 0.001),
      amount * amount
    );
    const tinted = shifted(color, vivid, amount);

    const lit = d.vec3f(amount * std.clamp(g.lightIntensity / 1.3, 0, 100));
    return std.saturate(std.mix(tinted, overlay(tinted, lit), amount));
  };

  /** `color` lightened by a flare from `source`, -1 to 1 across the image. */
  const flare = (color: d.v3f, p: d.Infer<typeof Point>, source: d.v2f) => {
    'use gpu';
    const f = settings.$.flare;
    const dist = std.saturate(std.distance(source, p.at));
    const angle = std.atan2(source.y - p.at.y, source.x - p.at.x);
    const spot = f.spotIntensity / (dist * f.falloff + 0.1);
    const rings =
      f.ringIntensity *
      (std.sin(dist * 10) / (dist * f.falloff + 0.5) +
        std.sin(dist * 20) / (dist * f.falloff + 0.3));

    // Rays that turn, and change in length and width, as the light moves
    const wobble = std.abs(std.sin(p.light.x)) + std.abs(std.cos(p.light.y));
    const length = 0.25 + 0.95 * std.abs(std.sin(angle * 3 * wobble)) * wobble;
    const width = 0.05 + 1.15 * std.abs(std.cos(angle * 13 * wobble)) + wobble;
    const ray = std.abs(std.sin(angle * f.rayCount + wobble));
    const rays =
      std.pow(ray, 15 * width) *
      f.rayIntensity *
      std.max(1 - dist * length, 0) *
      wobble;

    const amount = std.saturate(
      (spot + rings + rays) * (1 - dist) * f.flareIntensity
    );
    const hsl = rgbToHsl(color);
    return hslToRgb(d.vec3f(hsl.xy, std.saturate(hsl.z + amount)));
  };

  const glareFlare: Step = (color, p) => {
    'use gpu';
    return flare(color, p, p.light + d.vec2f(-0.2, -0.1));
  };

  /** A flare whose source swings along a parabola as the light moves. */
  const glareFlareParabolic: Step = (color, p) => {
    'use gpu';
    const swung = p.light + d.vec2f(-0.6, 0);
    return flare(color, p, d.vec2f(swung.x * swung.x, 2.2 * swung.y * swung.x));
  };

  /** Rainbow bands, moved on `offset` band spacings and sliding `sway` ways with the light. */
  const bandsOf = (offset: number, sway: 1 | -1) => {
    const bands: Step = (color, p) => {
      'use gpu';
      const h = settings.$.holo;
      const angle = std.radians(h.directionDegree);
      const across = d.vec2f(std.sin(angle), std.cos(angle));
      // `holoMultiplier` bands from corner to corner
      const spacing =
        (std.abs(across.x) + std.abs(across.y)) /
        std.max(h.holoMultiplier, 1e-5);
      const slide = std.dot(p.light, across) * h.rotationShiftPower * sway;
      const along = std.fract(
        (std.dot(p.uv, across) + slide) / spacing + h.shift + offset
      );

      // A band spans `holoSize` after its soft leading edge, and fades out over as long again
      const size = std.max(h.holoSize, 1e-5);
      const ease = std.max(size * h.holoEaseSize, 1e-5);
      const outside = std.max(ease - along, along - ease - size) / ease;
      const edge = std.saturate(outside);
      const shows = (1 - h.holoVisibility) * (1 - edge * edge);

      // Red through violet across the band, with grain, the other way for bands that slide back
      const t = (along - ease) / size;
      const sweep = (1 - std.cos(Math.PI * t)) / 2;
      randf.seed2(p.uv);
      const grain = (randf.sample() - 0.5) * 0.22;
      const hue = (sway > 0 ? sweep : 1 - sweep) * 0.85 - 0.06 + grain;
      const rainbow = hsvToRgb(d.vec3f(std.fract(hue), h.holoSaturation, 1));
      return std.mix(color, rainbow, shows);
    };
    return bands;
  };

  const holo = bandsOf(0, 1);
  // A second set between the first, sliding the other way
  const doubleHolo = chain([holo, bandsOf(0.59, -1)]);

  /** A sparkle near the light where the mask's chosen channels are low, in the image's colours. */
  const reverseHolo: Step = (color, p) => {
    'use gpu';
    const s = settings.$;
    const r = s.reverseHolo;
    const mask = std.textureSample(maskView.$, sampler.$, p.uv);
    const channels = d.vec3f(r.redChannel, r.greenChannel, r.blueChannel);
    const low = (1 - std.dot(mask.xyz, channels)) * mask.w;

    const reached = reach(p);
    const lit = glow(reached) * low * std.pow(reached, 1.5);
    const amount = lit * lit;
    const strength = 1.5 * std.clamp(s.glare.lightIntensity, 1, 100) * amount;
    return std.mix(
      color,
      std.saturate(shifted(p.base, p.base, amount) * strength),
      std.saturate(amount)
    );
  };

  /** Whether the highlight colours leave `color` without effects. */
  const excluded = (color: d.v3f) => {
    'use gpu';
    const s = settings.$;
    const hsl = rgbToHsl(color);
    let matched = false;
    for (let i = d.u32(0); i < s.highlightCount; i++) {
      const m = s.highlights[i] as d.Infer<typeof Highlight>;
      const rgb =
        std.all(std.ge(color, m.baseColor - m.lower)) &&
        std.all(std.le(color, m.baseColor + m.upper));
      const inHue = std.mod(hsl.x - m.hueStart + 360, 360) <= m.hueRange;
      const inRange =
        std.all(std.ge(hsl.yz, m.minLimits)) &&
        std.all(std.le(hsl.yz, m.maxLimits));
      matched = matched || std.select(rgb, inHue && inRange, m.hsl === 1);
    }
    return matched !== (s.highlightInclusive === 1);
  };

  /** Puts back the image where the highlight colours leave it without effects. */
  const highlights: Step = (color, p) => {
    'use gpu';
    if (excluded(p.base)) {
      const debug = settings.$.highlightDebug === 1;
      return std.select(p.base, d.vec3f(1, 0, 0), debug);
    }
    return d.vec3f(color);
  };

  // Only the listed steps, in order, reach the shader
  const steps = {
    glare,
    glareFlare,
    glareFlareParabolic,
    holo,
    doubleHolo,
    reverseHolo,
  };
  const listed = [...new Set(effects.map(({ name }) => steps[name]))];
  const drawn = chain(
    highlightColors.length > 0 ? [...listed, highlights] : listed
  );

  const finish = (uv: d.v2f, light: d.v2f) => {
    'use gpu';
    const base = std.textureSample(view.$, sampler.$, uv);
    const p = Point({ uv, at: uv * 2 - 1, light, base: base.xyz });
    return d.vec4f(drawn(base.xyz, p) * base.w, base.w);
  };

  return { settings, finish };
}

// The component's effect list and highlight colours, as settings

type Options<S extends d.AnyWgslData> = Partial<d.Infer<S>>;

/** The glare's options; its colour options also go in `glareColor`, as in 0.x. */
type GlareOptions = Options<typeof Glare> & {
  glareColor?: Pick<
    Options<typeof Glare>,
    'hueBlendPower' | 'hueShiftAngleMin' | 'hueShiftAngleMax'
  >;
};

export type Effect =
  | { name: 'glare'; options?: GlareOptions }
  | {
      name: 'glareFlare' | 'glareFlareParabolic';
      options?: Options<typeof Flare>;
    }
  | { name: 'holo' | 'doubleHolo'; options?: Options<typeof Holo> }
  | {
      name: 'reverseHolo';
      options?: Options<typeof ReverseHolo> & GlareOptions;
    };

const glareOnly: readonly Effect[] = [{ name: 'glare' }];

type Rgb = readonly [number, number, number];

/**
 * Colours that keep the effects: by `baseColor`, 0 to 255, within `rgbToleranceRange`; or, once
 * `hueMin` or `hueMax` is given, by hue in degrees, saturation and lightness. `debugMode` paints
 * the colours left without effects red.
 */
export interface ColorMask {
  baseColor?: Rgb;
  rgbToleranceRange?: { upper?: Rgb; lower?: Rgb };
  hueMin?: number;
  hueMax?: number;
  saturationMin?: number;
  saturationMax?: number;
  lightnessMin?: number;
  lightnessMax?: number;
  debugMode?: boolean;
}

const groups = ['glare', 'flare', 'holo', 'reverseHolo'] as const;

const rgb = ([r, g, b]: Rgb) => d.vec3f(r / 255, g / 255, b / 255);

const black: Rgb = [0, 0, 0];
const within: Rgb = [20, 20, 20];

const wrapHue = (degrees: number) => ((degrees % 360) + 360) % 360;

const highlight = (mask: ColorMask): d.Infer<typeof Highlight> => {
  const byHue = mask.hueMin !== undefined || mask.hueMax !== undefined;
  const {
    hueMin = 0,
    hueMax = 360,
    saturationMin = 0.2,
    saturationMax = 1,
    lightnessMin = 0.3,
    lightnessMax = 0.9,
    baseColor = black,
    rgbToleranceRange: { upper = within, lower = within } = {},
  } = mask;
  // Equal ends pick one hue; 0 to 360 is the whole circle
  const hueStart = wrapHue(hueMin);
  const hueRange =
    wrapHue(wrapHue(hueMax) - hueStart) || (hueMin === hueMax ? 0 : 360);
  return {
    baseColor: rgb(baseColor),
    lower: rgb(lower),
    upper: rgb(upper),
    hsl: Number(byHue),
    hueStart,
    hueRange,
    minLimits: d.vec2f(saturationMin, lightnessMin),
    maxLimits: d.vec2f(saturationMax, lightnessMax),
  };
};

/** The settings for an effect list's options; options of the same kind merge, later ones winning. */
export function settingsOf(
  effects: readonly Effect[],
  highlightColors: readonly ColorMask[] = [],
  inclusive = true
): SettingsValues {
  const settings = defaults();
  for (const { options = {} } of effects) {
    const { glareColor, ...flat } = options as GlareOptions;
    for (const [key, value] of Object.entries({ ...flat, ...glareColor })) {
      const group = groups.find((g) => key in settings[g]);
      if (group && value !== undefined) {
        Object.assign(settings[group], { [key]: value });
      }
    }
  }

  const masks = highlightColors.slice(0, MAX_HIGHLIGHTS).map(highlight);
  settings.highlights.splice(0, masks.length, ...masks);
  settings.highlightCount = masks.length;
  settings.highlightInclusive = Number(inclusive);
  settings.highlightDebug = Number(highlightColors.some((m) => m.debugMode));
  return settings;
}

const hueOf = ([r, g, b]: Rgb) => {
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  if (range === 0) return 0;
  const sector =
    max === r
      ? (g - b) / range
      : max === g
        ? (b - r) / range + 2
        : (r - g) / range + 4;
  return wrapHue(sector * 60);
};

/** A highlight of the hues within `tolerance` degrees of `color`'s. */
export const createHighlightColor = (color: Rgb, tolerance = 15): ColorMask => {
  const hue = hueOf(color);
  return {
    hueMin: wrapHue(hue - tolerance),
    hueMax: wrapHue(hue + tolerance),
  };
};

export const ColorPresets = {
  RED: [255, 0, 0],
  GREEN: [0, 255, 0],
  BLUE: [0, 0, 255],
  YELLOW: [255, 255, 0],
  CYAN: [0, 255, 255],
  MAGENTA: [255, 0, 255],
  WHITE: [255, 255, 255],
  BLACK: [0, 0, 0],
  GRAY: [128, 128, 128],
  LIGHT_GRAY: [211, 211, 211],
  DARK_GRAY: [105, 105, 105],
  ORANGE: [255, 165, 0],
  PURPLE: [128, 0, 128],
  BROWN: [165, 42, 42],
  PINK: [255, 192, 203],
  LIME_GREEN: [50, 205, 50],
  FOREST_GREEN: [34, 139, 34],
  OLIVE: [128, 128, 0],
  TEAL: [0, 128, 128],
  NAVY: [0, 0, 128],
  ROYAL_BLUE: [65, 105, 225],
  SKY_BLUE: [135, 206, 235],
  INDIGO: [75, 0, 130],
  VIOLET: [238, 130, 238],
  MAROON: [128, 0, 0],
  GOLD: [255, 215, 0],
  TOMATO: [255, 99, 71],
  SALMON: [250, 128, 114],
  BEIGE: [245, 245, 220],
  POTATO: [222, 184, 135],
} as const satisfies Record<string, Rgb>;

/** Highlights of each preset's hue, ±15°. */
export const ColorHighlightPresets = Object.fromEntries(
  Object.entries(ColorPresets).map(([name, color]) => [
    name,
    createHighlightColor(color),
  ])
) as Record<keyof typeof ColorPresets, ColorMask>;

export const HSVColorsPreset = {
  RED: { hueMin: 330, hueMax: 15 },
  ORANGE: { hueMin: 15, hueMax: 45 },
  YELLOW: { hueMin: 45, hueMax: 75 },
  GREEN: { hueMin: 75, hueMax: 165 },
  BLUE: { hueMin: 165, hueMax: 255 },
  VIOLET: { hueMin: 255, hueMax: 285 },
  MAGENTA: { hueMin: 285, hueMax: 330 },
  TRUE_RED: { hueMin: 345, hueMax: 15 },
  CRIMSON: { hueMin: 330, hueMax: 350 },
  ROSE: { hueMin: 315, hueMax: 335 },
  PINK: { hueMin: 300, hueMax: 330 },
  CORAL: { hueMin: 10, hueMax: 30 },
  TRUE_ORANGE: { hueMin: 20, hueMax: 45 },
  AMBER: { hueMin: 35, hueMax: 50 },
  TRUE_YELLOW: { hueMin: 45, hueMax: 65 },
  GOLD: { hueMin: 40, hueMax: 55 },
  LIME: { hueMin: 65, hueMax: 90 },
  CHARTREUSE: { hueMin: 70, hueMax: 100 },
  TRUE_GREEN: { hueMin: 90, hueMax: 140 },
  EMERALD: { hueMin: 130, hueMax: 160 },
  MINT: { hueMin: 140, hueMax: 170 },
  TEAL: { hueMin: 160, hueMax: 180 },
  CYAN: { hueMin: 170, hueMax: 195 },
  TURQUOISE: { hueMin: 165, hueMax: 190 },
  AZURE: { hueMin: 190, hueMax: 215 },
  TRUE_BLUE: { hueMin: 210, hueMax: 240 },
  ROYAL_BLUE: { hueMin: 225, hueMax: 250 },
  INDIGO: { hueMin: 240, hueMax: 260 },
  TRUE_VIOLET: { hueMin: 250, hueMax: 280 },
  PURPLE: { hueMin: 260, hueMax: 290 },
  TRUE_MAGENTA: { hueMin: 285, hueMax: 315 },
  FUCHSIA: { hueMin: 295, hueMax: 325 },
  GRAY: { hueMin: 0, hueMax: 360, saturationMax: 0.2, saturationMin: 0 },
  WHITE: {
    hueMin: 0,
    hueMax: 360,
    saturationMin: 0,
    lightnessMin: 0.9,
    lightnessMax: 1,
  },
  BLACK: {
    hueMin: 0,
    hueMax: 360,
    saturationMin: 0,
    lightnessMin: 0,
    lightnessMax: 0.2,
  },
} as const satisfies Record<string, ColorMask>;
