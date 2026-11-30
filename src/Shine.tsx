import type { Frame, Surface } from '@typegpu/kit';
import * as images from '@typegpu/kit/images';
import { useScene } from '@typegpu/kit/native/react';
import { Asset } from 'expo-asset';
import { useEffect } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import {
  SensorType,
  type SharedValue,
  useAnimatedSensor,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { Canvas } from 'react-native-webgpu';
import type { TgpuRoot } from 'typegpu';
import * as effects from './effects';
import * as card from './kit';

/** A URI, or a `require`d asset. */
export type ImageSource = string | number;

type Light = { x: number; y: number };

export interface ShineProps {
  image: ImageSource;
  width: number;
  height: number;
  /** The effects, drawn in order. Default `[{ name: 'glare' }]`. */
  effects?: readonly effects.Effect[];
  /** Colours that keep the effects, or lose them with `isHighlightInclusive` false. */
  highlightColors?: readonly effects.ColorMask[];
  /** True: effects only on the highlight colours. False: everywhere but on them. Default true. */
  isHighlightInclusive?: boolean;
  /** The image the reverse holo reads its channels from. Default `image`. */
  mask?: ImageSource;
  /** Where the light is, -1 to 1 across and down. Default from the device's tilt. */
  lightPosition?: SharedValue<Light>;
  /**
   * Leans the card toward the light: `intensity` degrees at full tilt, seen from `perspective`
   * points away. Default 10 and 300.
   */
  translateViewIn3d?: boolean | { perspective?: number; intensity?: number };
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

interface Settings {
  effects: effects.SettingsValues;
  card: card.SettingsValues;
}

/** The image at `source`, as stored: the effects work on its sRGB values. */
async function load(root: TgpuRoot, source: ImageSource) {
  const asset =
    typeof source === 'number'
      ? Asset.fromModule(source)
      : Asset.fromURI(source);
  await asset.downloadAsync();
  const file = await fetch(asset.localUri ?? asset.uri);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = file.headers.get('content-type') ?? 'image/png';
  return images.create(root, await images.decode({ bytes, mimeType }), {
    color: 'linear',
  });
}

interface SceneOptions {
  props: ShineProps;
  settings: Settings;
  tilt: SharedValue<Light>;
}

async function createScene(
  root: TgpuRoot,
  surface: Surface,
  options: SceneOptions
) {
  const { props, settings, tilt } = options;
  const { image, mask } = props;
  const [picture, maskPicture] = await Promise.all([
    load(root, image),
    mask === undefined ? undefined : load(root, mask),
  ]);

  const look = effects.create(root, picture, {
    effects: props.effects,
    highlightColors: props.highlightColors,
    inclusive: props.isHighlightInclusive,
    mask: maskPicture,
  });
  const shine = card.create(root, {
    format: surface.format,
    finish: look.finish,
    settings: settings.card,
  });
  await shine.initAsync();

  return {
    update(next: Settings) {
      shine.settings.write(next.card);
      look.settings.write(next.effects);
    },
    frame(frame: Frame) {
      shine.tilt.write([tilt.value.x, tilt.value.y]);
      const pass = frame.encoder.beginRenderPass({
        colorAttachments: { view: surface.view(frame) },
      });
      shine.draw(pass);
      pass.end();
    },
    destroy() {
      picture.destroy();
      maskPicture?.destroy();
    },
  };
}

/** The light from `lightPosition`, or from gravity against where the device rested at first. */
function useTilt(lightPosition?: SharedValue<Light>) {
  const gravity = useAnimatedSensor(SensorType.GRAVITY, { interval: 20 });
  const rest = useSharedValue({ x: 0, y: 0, samples: 0 });
  const tilt = useSharedValue<Light>({ x: 0, y: 0 });

  useDerivedValue(() => {
    if (lightPosition) {
      tilt.value = lightPosition.value;
      return;
    }
    // The first 40 samples average to the rest position
    const g = gravity.sensor.value;
    const r = rest.value;
    if (r.samples < 40) {
      rest.value = {
        x: r.x + g.x / 40,
        y: r.y + g.y / 40,
        samples: r.samples + 1,
      };
      return;
    }

    // Smoothed, settling at about a fifth of gravity's change from rest
    const clamp = (v: number) => Math.min(1, Math.max(-1, v));
    tilt.value = {
      x: clamp(0.51 * tilt.value.x + 0.09 * (g.x - r.x)),
      y: clamp(0.51 * tilt.value.y - 0.09 * (g.y - r.y)),
    };
  });
  return tilt;
}

function ShineCanvas(props: ShineProps) {
  const { width, height, translateViewIn3d = false } = props;
  const tilt = useTilt(props.lightPosition);
  const { perspective = 300, intensity = 10 } =
    typeof translateViewIn3d === 'object' ? translateViewIn3d : {};
  const settings: Settings = {
    effects: effects.settingsOf(
      props.effects ?? [],
      props.highlightColors,
      props.isHighlightInclusive
    ),
    card: {
      lean: translateViewIn3d ? intensity : 0,
      perspective: perspective / ((width + height) / 4),
    },
  };

  const { canvas, scene, error } = useScene(
    createScene,
    { props, settings, tilt },
    { on: 'js', alphaMode: 'premultiplied' }
  );
  if (error) throw error;

  const changed = JSON.stringify(settings);
  useEffect(() => {
    scene?.send(({ scene: s }, next: Settings) => s.update(next), settings);
    // `changed` stands for `settings`, a new object each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, changed]);

  // A leaning card shrinks to fit its canvas, so the canvas grows past the card's own box
  const grow = 1 / card.fit(settings.card.lean, settings.card.perspective);
  const [w, h] = [width * grow, height * grow];
  return (
    <View style={props.containerStyle}>
      <Canvas
        {...canvas}
        style={[
          {
            width: w,
            height: h,
            marginHorizontal: (width - w) / 2,
            marginVertical: (height - h) / 2,
          },
          props.style,
        ]}
      />
    </View>
  );
}

/**
 * An image with interactive shine. A new `image` or `mask`, a change in which effects draw, or
 * highlight colours added or removed, starts it again: they decide what the shader holds.
 */
export function Shine(props: ShineProps) {
  const names = props.effects?.map(({ name }) => name).join() ?? 'glare';
  const highlighted = (props.highlightColors?.length ?? 0) > 0;
  const key = `${props.image}|${props.mask}|${names}|${highlighted}`;
  return <ShineCanvas key={key} {...props} />;
}
