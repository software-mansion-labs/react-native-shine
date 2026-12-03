# Using react-native-shine

Shine draws an image with glare, lens flares and holo effects, lit by a light that follows the device's tilt or a position you pass in. It comes in two forms:

- `Shine` and `ShineGroup`, React Native components, from `react-native-shine`.
- [TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/) modules that draw into your own scene: the card from `react-native-shine/kit`, and its effects from `react-native-shine/effects`.

## The component

```tsx
import { Shine } from 'react-native-shine';

<Shine
  image={require('./card.png')}
  width={300}
  height={420}
  effects={[{ name: 'glare' }, { name: 'holo' }]}
/>;
```

| Prop                   | Type                                                                        | Default                     |
| ---------------------- | --------------------------------------------------------------------------- | --------------------------- |
| `image`                | URI string or `require`d asset                                              | required                    |
| `width`, `height`      | `number`, in points                                                         | required                    |
| `effects`              | `Effect[]`, drawn in order                                                  | `[{ name: 'glare' }]`       |
| `highlightColors`      | `ColorMask[]`, at most 8                                                    | none                        |
| `isHighlightInclusive` | `boolean`: effects only on the highlight colours, or everywhere but on them | `true`                      |
| `mask`                 | URI string or `require`d asset, the image `reverseHolo` reads               | `image`                     |
| `lightPosition`        | `SharedValue<{ x, y }>`, -1 to 1 across and down                            | the device's tilt           |
| `translateViewIn3d`    | `boolean \| { perspective?, intensity? }`                                   | `false`                     |
| `runtime`              | `'js' \| 'worker' \| 'ui'`, needs worklets' Bundle Mode off the JS runtime  | `'js'`                      |
| `paused`               | `boolean`, pauses rendering                                                 | `false`                     |
| `onError`              | `(error: Error) => void`, receives image and scene errors                   | throws to an error boundary |
| `style`                | style of the canvas                                                         |                             |
| `containerStyle`       | style of the view around it                                                 |                             |

A new `image` or `mask`, a change in which effects draw, or highlight colours added or removed starts it again, since those decide what its shader holds. Other changes, such as effect options and the colours themselves, apply without restarting.

`ShineGroup` takes the same props apart from `image`, `width` and `height`. It renders its children once, captures them and then shines the capture.

Each `Shine` asks for its own GPU device unless a `<GPUDeviceProvider>` from `react-native-webgpu` is above it. Wrap your app in one when several cards are on screen.

### Off the JS runtime

`Shine` and `ShineGroup` default to `runtime="js"`. Set `runtime="worker"` to share one worker across cards, or `runtime="ui"` to draw on the UI runtime.

Follow [TypeGPU Kit's Bundle Mode setup](https://docs.swmansion.com/typegpu-kit/getting-started/#setting-up-a-project). Add `'react-native-shine/lib/module/hosts.js'` alongside `'@typegpu/kit'` in the Worklets Babel plugin's `importForwarding.relativePaths`. Put `import 'react-native-webgpu';` first in your app's entry file.

### Effects

Effects draw in the list's order, each over the ones before it. An effect listed twice draws once, at its first place; options of the same kind merge, later ones winning. An empty list draws the image plain.

| `name`                              | What it draws                                                             | `options`                                                                                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `glare`                             | a glow around the light that brightens and hue-shifts the image           | `glowPower` 0.5, `glareIntensity` 0.4, `lightIntensity` 1.1, `hueBlendPower` 1, `hueShiftAngleMin` -30, `hueShiftAngleMax` 30, `blur` 0 (a mip level)               |
| `glareFlare`, `glareFlareParabolic` | a lens flare of a spot, rings and rays, near the light or swinging        | `flareIntensity` 0.7, `spotIntensity` 0.7, `ringIntensity` 0.1, `rayIntensity` 0.8, `falloff` 8, `rayCount` 4                                                       |
| `holo`, `doubleHolo`                | rainbow bands that slide with the light; one set, or two that slide apart | `directionDegree` 45, `shift` 0.1, `rotationShiftPower` 0.6, `holoSize` 0.12, `holoMultiplier` 2.5, `holoEaseSize` 0.2, `holoVisibility` 0.88, `holoSaturation` 0.5 |
| `reverseHolo`                       | a sparkle near the light where the mask's chosen channels are low         | `redChannel` 1, `greenChannel` 0, `blueChannel` 0, and the glare's options, which it shares                                                                         |

The glare's `hueBlendPower`, `hueShiftAngleMin` and `hueShiftAngleMax` also go in a nested `glareColor`, as in 0.x.

### Highlight colours

`highlightColors` keep the effects on some colours of the image and off the rest, or the other way round with `isHighlightInclusive={false}`. A `ColorMask` picks colours by RGB or by HSL:

```ts
{ baseColor: [200, 110, 70], rgbToleranceRange: { upper: [75, 80, 80] } } // RGB, 0 to 255, ±20 by default
{ hueMin: 180, hueMax: 290, saturationMin: 0.2 }                          // HSL once hueMin or hueMax is set
```

`HSVColorsPreset` holds ready hue ranges, and `createHighlightColor(rgb, tolerance)` makes one around a colour's hue. Set `debugMode: true` on a mask to paint the colours left without effects red.

## The kit modules

The modules follow the kit's rules: they borrow your root, `draw` records into your render pass, and nothing submits. They import no React Native, so they run in any scene, on the web too.

- `react-native-shine/kit` is the card: it leans toward the light and draws a finish, a `'use gpu'` function from a point of the card and the light to its colour.
- `react-native-shine/effects` makes the effects' finish. A finish of your own works too.

```ts
import * as images from '@typegpu/kit/images';
import * as effects from 'react-native-shine/effects';
import * as card from 'react-native-shine/kit';

export async function createScene(
  root: TgpuRoot,
  surface: Surface,
  picture: images.Picture
) {
  const image = images.create(root, picture, { color: 'linear' });
  const look = effects.create(root, image, {
    effects: [{ name: 'glare' }, { name: 'holo' }],
  });
  const shine = card.create(root, {
    format: surface.format,
    finish: look.finish,
    settings: { lean: 10, perspective: 2 },
  });
  await shine.initAsync();

  return {
    frame(frame: Frame) {
      shine.tilt.write([Math.cos(frame.time), Math.sin(frame.time)]);
      const pass = frame.encoder.beginRenderPass({
        colorAttachments: { view: surface.view(frame) },
      });
      shine.draw(pass);
      pass.end();
    },
    destroy: () => image.destroy(),
  };
}
```

- The card's `tilt` holds the light, -1 to 1 across and down. Write it each frame.
- `card.create` defaults to premultiplied source-over blending. Override it with `blend` or pass `blend: false` to disable it. It also accepts `depthStencil`, `multisample` and partial `settings`.
- The card's `settings` hold its lean, and the effects' `settings` their options and highlight colours: write `effects.settingsOf(list, colors)` to change them. Which effects draw, and whether highlight colours apply, is fixed at `create`, so the shader holds only those.
- `finish(uv, light)` returns sRGB with premultiplied alpha, so a shader of your own can call it too.
- Create the image with `color: 'linear'` and the mask with `{ color: 'linear', mips: false }`. The effects work on the sRGB values as stored.

## From 0.x

- The effects look as they did, with a few rough edges smoothed:
  - Effects build on each other in the list's order, where a glare or flare used to wipe out the effects before it.
  - Light stays on the image instead of spilling past its transparent edges.
  - `spotIntensity` sets the flare's spot, which followed `flareIntensity` before.
  - `directionDegree` turns the holo bands through every angle, where 0.x mirrored angles past 90°.
- `imageURI` and `maskURI` are now `image` and `mask`, and also take `require`d assets.
- The `blur` prop is now the glare's `blur` option, a mip level.
- The vector types and helpers (`V2d`, `V3d`, `rotateV2d` and the rest) and the orientation utilities (`useOrientation`, `subscribeToOrientationChange`, `getAngleFromDimensions`, `isLandscapeMode`) are no longer exported: `lightPosition` takes any `{ x, y }`, and Reanimated's sensor already follows the interface orientation.
- `translateViewIn3d` leans the card in its shader, so it no longer clips against views behind it.
