import * as images from '@typegpu/kit/images';
import { useScene } from '@typegpu/kit/native/react';
import * as runtimes from '@typegpu/kit/native/runtimes';
import { Asset } from 'expo-asset';
import { useEffect, useRef, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import {
  SensorType,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedSensor,
  useSharedValue,
} from 'react-native-reanimated';
import { Canvas } from 'react-native-webgpu';
import * as effects from './effects';
import { shineScene, update } from './hosts';
import * as card from './kit';
import type { Settings } from './scene';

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
  /**
   * Where the card draws: the JS runtime, a worker shared by every card, or the UI runtime. Off the
   * JS runtime it needs worklets' Bundle Mode. Default `'js'`.
   */
  runtime?: 'js' | 'worker' | 'ui';
  /** Pauses scene rendering while true. Default false. */
  paused?: boolean;
  /** Receives image and scene errors. By default, errors reach the nearest error boundary. */
  onError?: (error: Error) => void;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

/** In-flight Android release drawable extractions, keyed by AssetModule's cache identity. */
const pendingExtractions = new Map<string, Promise<string>>();

async function resolveUri(source: ImageSource): Promise<string> {
  if (typeof source === 'string') {
    return source.startsWith('/') ? `file://${source}` : source;
  }
  const asset = Asset.fromModule(source);
  // On Android release builds, expo-asset leaves bundled drawables as scheme-less resource names
  // marked downloaded for <Image>; re-wrapping forces native extraction to a readable `file://`
  // URI, coalesced while in flight because AssetModule writes directly to the cache path.
  if (asset.localUri && !asset.localUri.includes(':')) {
    const key = `${asset.hash ?? asset.uri}\0${asset.type}`;
    let pending = pendingExtractions.get(key);
    if (!pending) {
      const fresh = new Asset({
        name: asset.name,
        type: asset.type,
        hash: asset.hash,
        uri: asset.uri,
      });
      pending = fresh
        .downloadAsync()
        .then(() => fresh.localUri ?? fresh.uri)
        .finally(() => {
          pendingExtractions.delete(key);
        });
      pendingExtractions.set(key, pending);
    }
    return pending;
  }
  await asset.downloadAsync();
  return asset.localUri ?? asset.uri;
}

/** A file's pixels, decoded on the JS runtime, which alone can decode files. */
async function decode(source: ImageSource) {
  const file = await fetch(await resolveUri(source));
  if (!file.ok) throw new Error(`Failed to load image (${file.status})`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = file.headers.get('content-type') ?? 'image/png';
  return images.decode({ bytes, mimeType });
}

interface Pictures {
  image: images.Picture;
  mask?: images.Picture;
  /** The sources they were decoded from. */
  from: string;
}

function closePicture(picture?: images.Picture) {
  if (picture && 'close' in picture) picture.close();
}

/** `image` and `mask` decoded, keeping the last ones until the next are. */
function usePictures(image: ImageSource, mask?: ImageSource) {
  const [pictures, setPictures] = useState<Pictures>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    let live = true;
    setError(undefined);
    async function load() {
      const results = await Promise.allSettled([
        decode(image),
        mask === undefined ? undefined : decode(mask),
      ]);
      const [decoded, decodedMask] = results;
      if (
        !live ||
        decoded.status === 'rejected' ||
        decodedMask.status === 'rejected'
      ) {
        for (const result of results) {
          if (result.status === 'fulfilled') closePicture(result.value);
        }
        const rejected = results.find((result) => result.status === 'rejected');
        if (live && rejected) {
          const thrown: unknown = rejected.reason;
          setError(
            thrown instanceof Error ? thrown : new Error(String(thrown))
          );
        }
        return;
      }
      setPictures({
        image: decoded.value,
        mask: decodedMask.value,
        from: `${image}|${mask}`,
      });
    }
    load();
    return () => {
      live = false;
    };
  }, [image, mask]);
  return { pictures, error };
}

function useShineError(
  error: Error | undefined,
  onError: ShineProps['onError']
) {
  const report = useRef(onError);
  const reported = useRef<Error>(undefined);

  useEffect(() => {
    report.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!error || !report.current || reported.current === error) return;
    reported.current = error;
    report.current(error);
  }, [error]);

  if (error && !onError) throw error;
}

function ShinePlaceholder({ width, height, containerStyle }: ShineProps) {
  return <View style={[{ width, height }, containerStyle]} />;
}

let worker: runtimes.Runtime | undefined;

/** One worker for every card: worklets can't destroy runtimes. */
const sharedWorker = () => (worker ??= runtimes.worker({ name: 'Shine' }));

function ExternalLight({
  lightPosition,
  cell,
}: {
  lightPosition: SharedValue<Light>;
  cell: runtimes.Cell<Light>;
}) {
  useAnimatedReaction(
    () => lightPosition.value,
    (value) => {
      cell.write(value);
    }
  );
  return null;
}

function GravityLight({ cell }: { cell: runtimes.Cell<Light> }) {
  const { sensor } = useAnimatedSensor(SensorType.GRAVITY, { interval: 20 });
  const rest = useSharedValue({ x: 0, y: 0, samples: 0 });
  const tilt = useSharedValue<Light>({ x: 0, y: 0 });

  useAnimatedReaction(
    () => sensor.value,
    (g, previous) => {
      // The mapper also runs once at startup, before observing any sensor updates.
      if (previous === null) return;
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
      cell.write(tilt.value);
    }
  );
  return null;
}

function ShineCanvas(props: ShineProps & { pictures: Pictures }) {
  const { width, height, translateViewIn3d = false, runtime = 'js' } = props;
  const [light] = useState(() => runtimes.cell({ x: 0, y: 0 }));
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
      perspective: perspective / Math.max((width + height) / 4, 1),
    },
  };

  const { canvas, scene, error } = useScene(
    shineScene,
    {
      image: props.pictures.image,
      mask: props.pictures.mask,
      look: {
        effects: props.effects,
        highlightColors: props.highlightColors,
        inclusive: props.isHighlightInclusive,
      },
      settings,
      light,
    },
    {
      on: runtime === 'worker' ? sharedWorker() : runtime,
      alphaMode: 'premultiplied',
      paused: props.paused,
    }
  );

  const changed = JSON.stringify(settings);
  useEffect(() => {
    scene?.send(update, settings);
    // `changed` stands for `settings`, a new object each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, changed]);

  useShineError(error, props.onError);
  if (error) return <ShinePlaceholder {...props} />;

  // A leaning card shrinks to fit its canvas, so the canvas grows past the card's own box
  const grow = 1 / card.fit(settings.card.lean, settings.card.perspective);
  const [w, h] = [width * grow, height * grow];
  return (
    <View style={props.containerStyle}>
      {props.lightPosition ? (
        <ExternalLight lightPosition={props.lightPosition} cell={light} />
      ) : (
        <GravityLight cell={light} />
      )}
      <Canvas
        {...canvas}
        style={[
          props.style,
          {
            width: w,
            height: h,
            marginHorizontal: (width - w) / 2,
            marginVertical: (height - h) / 2,
          },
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
  const { pictures, error } = usePictures(props.image, props.mask);
  useShineError(error, props.onError);
  if (error || !pictures) return <ShinePlaceholder {...props} />;
  const names = props.effects?.map(({ name }) => name).join() ?? 'glare';
  const highlighted = (props.highlightColors?.length ?? 0) > 0;
  const key = `${pictures.from}|${names}|${highlighted}`;
  return <ShineCanvas key={key} {...props} pictures={pictures} />;
}
