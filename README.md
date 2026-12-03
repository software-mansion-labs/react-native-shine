![image](./cover.png)
[![Ad](https://swm-delivery.com/www/images/zone-gh-react-native-shine-1?n=1)](https://swm-delivery.com/www/delivery/ck-slug.php?zoneid=zone-gh-react-native-shine-1&n=1)
[![Ad](https://swm-delivery.com/www/images/zone-gh-react-native-shine-2?n=1)](https://swm-delivery.com/www/delivery/ck-slug.php?zoneid=zone-gh-react-native-shine-2&n=1)
[![Ad](https://swm-delivery.com/www/images/zone-gh-react-native-shine-3?n=1)](https://swm-delivery.com/www/delivery/ck-slug.php?zoneid=zone-gh-react-native-shine-3&n=1)

Shine adds interactive glare, lens flares and holographic effects to images and views in React Native. It combines the effects in one render pass with [TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/).

TypeGPU eliminates dead code so only the effects you list compile into WGSL. Steady frames allocate no GPU resources.

![image](./shine_example_watch.gif)
![image](./shine_example_tree_small.gif)

---

## ⚙️ Installation

Install the library:

```sh
yarn add react-native-shine
# or
npm install react-native-shine
```

---

### 📦 Install Required Peer Dependencies

Shine runs on [TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/). Install it and the native modules in your app:

```sh
npm install @typegpu/kit typegpu @typegpu/noise @typegpu/color react-native-webgpu react-native-reanimated react-native-worklets
```

The default JS runtime needs no Babel or Metro setup beyond Reanimated's.

---

## 📋 Requirements

- React Native ≥ 0.88.1 (Expo SDK 58)
- `react-native-webgpu` ≥ 0.21.1
- `react-native-reanimated` ≥ 4.7 and `react-native-worklets` ≥ 0.13.1
- `typegpu` 0.12 and `@typegpu/kit` 0.1
- A WebGPU-capable device

> [!NOTE]
> If you’re using Expo, you’ll need a development build (`npx expo prebuild` or `expo run`), since Shine uses native modules.

---

## 🚀 Usage

```tsx
import { Shine } from 'react-native-shine';

export default function Card() {
  return (
    <Shine
      image={require('./card.png')}
      width={300}
      height={420}
      effects={[{ name: 'glare' }, { name: 'holo' }]}
    />
  );
}
```

TypeGPU Kit's `useScene` hosts `Shine` and `ShineGroup` on the JS runtime (`js`), a shared worker (`worker`), or the UI runtime (`ui`). See [Off the JS runtime](./USAGE.md#off-the-js-runtime) for setup.

For your own Kit scene, compose a finish with `react-native-shine/effects` and draw it with `react-native-shine/kit` into your render pass on React Native or the web. See the [usage guide](./USAGE.md) for examples.

---

## 🧪 Troubleshooting

If you encounter runtime or build issues:

- Make sure all peer dependencies are installed.
- Rebuild your app after installing native modules:

  ```sh
  # iOS
  cd ios && xcodebuild clean && cd ..
  npx react-native run-ios

  # Android
  cd android && ./gradlew clean && cd ..
  npx react-native run-android
  ```

  ```sh
  # Expo

  # iOS
  npx expo prebuild
  npx expo run:ios

  # Android
  npx expo prebuild
  npx expo run:android
  ```

- Clear bundler cache (helps with Metro native linking issues).

---

## 🧑‍💻 Contributing

Want to help improve `react-native-shine`?

Check out the [`CONTRIBUTING.md`](CONTRIBUTING.md) guide for instructions on how to build, test, and submit PRs.

We welcome shaders, GPU visual effects, demos, and bug fixes!

---

## Shine is created by Software Mansion

[![swm](https://logo.swmansion.com/logo?color=white&variant=desktop&width=150&tag=typegpu-github 'Software Mansion')](https://swmansion.com)

Since 2012 [Software Mansion](https://swmansion.com) is a software agency with
experience in building web and mobile apps. We are Core React Native
Contributors and experts in dealing with all kinds of React Native issues. We
can help you build your next dream product –
[Hire us](https://swmansion.com/contact/projects?utm_source=shine&utm_medium=readme).

<!-- automd:contributors author="software-mansion" -->

Made by [@software-mansion](https://github.com/software-mansion) and
[community](https://github.com/software-mansion-labs/react-native-shine/graphs/contributors) 💛
<br><br>
<a href="https://github.com/software-mansion-labs/react-native-shine/graphs/contributors">
<img src="https://contrib.rocks/image?repo=software-mansion-labs/react-native-shine" />
</a>

<!-- /automd -->
