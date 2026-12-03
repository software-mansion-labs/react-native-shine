import { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { GPUDeviceProvider } from 'react-native-webgpu';
import {
  HSVColorsPreset,
  Shine,
  type Effect,
  ShineGroup,
  type ShineProps,
} from 'react-native-shine';

// The watch's soft glare, and the blues it keeps to
const glare: Effect = {
  name: 'glare',
  options: { glowPower: 1.7, glareIntensity: 0.6, lightIntensity: 0.7 },
};
const blues = [
  HSVColorsPreset.CYAN,
  HSVColorsPreset.BLUE,
  HSVColorsPreset.TRUE_BLUE,
  HSVColorsPreset.ROYAL_BLUE,
  HSVColorsPreset.INDIGO,
  { hueMin: 180, hueMax: 290, saturationMin: 0.2, lightnessMin: 0 },
];

interface Card {
  name: string;
  image: number;
  /** Width over height. */
  aspect: number;
  effects: Effect[];
  highlightColors?: ShineProps['highlightColors'];
}

type Runtime = NonNullable<ShineProps['runtime']>;
const runtimes: Runtime[] = ['js', 'worker', 'ui'];
const lightModes = ['orbit', 'tilt'] as const;

const cards: Card[] = [
  {
    name: 'Watch',
    image: require('../assets/watch.png'),
    aspect: 1,
    effects: [glare],
    highlightColors: blues,
  },
  {
    name: 'Dragon rider',
    image: require('../assets/dragon_slop.png'),
    aspect: 742 / 1024,
    effects: [{ name: 'glare' }, { name: 'holo' }],
  },
  {
    name: 'Singularity',
    image: require('../assets/singularity_shift.png'),
    aspect: 864 / 1184,
    effects: [{ name: 'glare' }, { name: 'doubleHolo' }],
  },
  {
    name: 'Sunlit grove',
    image: require('../assets/tree.png'),
    aspect: 896 / 1152,
    effects: [{ name: 'glare' }, { name: 'reverseHolo' }],
  },
  {
    name: 'Jack of spades',
    image: require('../assets/card.png'),
    aspect: 394 / 445,
    effects: [{ name: 'glare' }, { name: 'glareFlareParabolic' }],
  },
];

export default function App() {
  const light = useSharedValue({ x: 0, y: 0 });
  const [runtime, setRuntime] = useState<Runtime>('js');
  const [mode, setMode] = useState<(typeof lightModes)[number]>('orbit');
  const lightPosition = mode === 'orbit' ? light : undefined;
  const width = Math.min(useWindowDimensions().width - 64, 320);

  const orbit = useFrameCallback(({ timeSinceFirstFrame }) => {
    const angle = timeSinceFirstFrame / 600;
    light.value = { x: 0.5 * Math.cos(angle), y: 0.5 * Math.sin(angle) };
  });
  useEffect(() => orbit.setActive(mode === 'orbit'), [orbit, mode]);

  return (
    <GPUDeviceProvider>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text style={styles.title}>react-native-shine</Text>
        <View style={styles.controls}>
          <View style={styles.switcher}>
            {runtimes.map((option) => (
              <Text
                key={option}
                onPress={() => setRuntime(option)}
                style={[styles.option, option === runtime && styles.chosen]}
              >
                {option}
              </Text>
            ))}
          </View>
          <View style={styles.switcher}>
            {lightModes.map((option) => (
              <Text
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: option === mode }}
                onPress={() => setMode(option)}
                style={[styles.option, option === mode && styles.chosen]}
              >
                {option}
              </Text>
            ))}
          </View>
        </View>
        {cards.map((card) => (
          <View key={card.name} style={styles.item}>
            <Shine
              image={card.image}
              width={width}
              height={width / card.aspect}
              lightPosition={lightPosition}
              runtime={runtime}
              translateViewIn3d
              effects={card.effects}
              highlightColors={card.highlightColors}
            />
            <Text style={styles.caption}>
              {card.name} · {card.effects.map((e) => e.name).join(' + ')}
            </Text>
          </View>
        ))}

        <View style={styles.item}>
          <ShineGroup
            lightPosition={lightPosition}
            runtime={runtime}
            translateViewIn3d
          >
            <View style={[styles.group, { width }]}>
              <Text style={styles.groupTitle}>Any view can shine</Text>
              <Text style={styles.groupText}>
                ShineGroup captures its children once, then shines them.
              </Text>
            </View>
          </ShineGroup>
          <Text style={styles.caption}>ShineGroup</Text>
        </View>
      </ScrollView>
    </GPUDeviceProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0b1016' },
  content: { alignItems: 'center', gap: 40, paddingVertical: 80 },
  title: { color: 'white', fontSize: 24, fontWeight: '700' },
  controls: { alignItems: 'center', gap: 8 },
  switcher: { flexDirection: 'row', gap: 8 },
  option: {
    color: '#8a97a8',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
  },
  chosen: { color: '#0b1016', backgroundColor: '#5aa9e6' },
  item: { alignItems: 'center', gap: 12 },
  caption: { color: '#8a97a8', fontSize: 13 },
  group: {
    padding: 24,
    gap: 8,
    borderRadius: 16,
    backgroundColor: '#5aa9e6',
  },
  groupTitle: { color: '#0b1016', fontSize: 20, fontWeight: '700' },
  groupText: { color: '#0b1016' },
});
