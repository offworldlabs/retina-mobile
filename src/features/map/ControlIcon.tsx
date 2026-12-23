import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Platform, useWindowDimensions } from 'react-native';

import { useTheme } from '@/theme';

const ICON_SIZE = 22;
const ICON_BOX = {
  width: ICON_SIZE,
  height: ICON_SIZE,
  alignItems: 'center',
  justifyContent: 'center',
} as const;

/**
 * The icon in one of the map's round controls, at one size whatever the system text size. Android
 * draws a symbol as a character of a font, which grows with the text size until the box around it
 * cuts it off, and SymbolView cannot turn that off, so it is asked for a character as much smaller
 * as the text is larger. The box would shrink with it and is given its own size. iOS draws an
 * image, which never grows.
 */
export function ControlIcon({ name }: { name: SymbolViewProps['name'] }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const android = Platform.OS === 'android';
  return (
    <SymbolView
      name={name}
      size={android ? ICON_SIZE / fontScale : ICON_SIZE}
      tintColor={colors.textPrimary}
      style={android ? ICON_BOX : undefined}
    />
  );
}
