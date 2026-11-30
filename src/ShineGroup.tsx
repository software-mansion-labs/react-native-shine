import { type PropsWithChildren, useState } from 'react';
import ViewShot from 'react-native-view-shot';
import { Shine, type ShineProps } from './Shine';

export type ShineGroupProps = PropsWithChildren<
  Omit<ShineProps, 'image' | 'width' | 'height'>
>;

/** Shines its children: renders them once, captures them, then shows the capture. */
export function ShineGroup({ children, ...props }: ShineGroupProps) {
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [image, setImage] = useState<string>();

  if (image && size) return <Shine {...props} {...size} image={image} />;
  return (
    <ViewShot
      captureMode="mount"
      options={{ format: 'png' }}
      onCapture={setImage}
      onCaptureFailure={console.warn}
      onLayout={({ nativeEvent: { layout } }) =>
        setSize({ width: layout.width, height: layout.height })
      }
    >
      {children}
    </ViewShot>
  );
}
