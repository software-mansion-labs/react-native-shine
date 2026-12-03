import { type PropsWithChildren, useEffect, useRef, useState } from 'react';
import ViewShot, { type ViewShotRef } from 'react-native-view-shot';
import { Shine, type ShineProps } from './Shine';

export type ShineGroupProps = PropsWithChildren<
  Omit<ShineProps, 'image' | 'width' | 'height'>
>;

/** Shines its children: renders them once, captures them, then shows the capture. */
export function ShineGroup({ children, ...props }: ShineGroupProps) {
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [image, setImage] = useState<string>();
  const shot = useRef<ViewShotRef>(null);
  const onError = useRef(props.onError);
  const measured = size !== undefined;

  useEffect(() => {
    onError.current = props.onError;
  }, [props.onError]);

  useEffect(() => {
    if (!measured) return;

    let live = true;
    const timer = setTimeout(() => {
      shot.current?.capture().then(
        (uri) => {
          if (live) setImage(uri);
        },
        (thrown: unknown) => {
          if (!live) return;
          const error =
            thrown instanceof Error ? thrown : new Error(String(thrown));
          const report = onError.current ?? console.warn;
          report(error);
        }
      );
    }, 50);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [measured]);

  if (image && size) return <Shine {...props} {...size} image={image} />;
  return (
    <ViewShot
      ref={shot}
      options={{ format: 'png' }}
      onLayout={({
        nativeEvent: {
          layout: { width, height },
        },
      }) => {
        if (width > 0 && height > 0) setSize({ width, height });
      }}
    >
      {children}
    </ViewShot>
  );
}
