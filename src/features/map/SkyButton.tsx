import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, View } from 'react-native';

import { useAuth } from '@/auth';
import { useTheme } from '@/theme';

// The same size as the map's other controls, which it cannot import from LiveMap.
const CONTROL_SIZE = 44;

/**
 * The round control on the live map that opens the sky view for the planes in it. The sky view
 * needs a session, so without one the control gives way to an empty space of its size.
 */
export function SkyButton() {
  const { colors } = useTheme();
  const router = useRouter();
  const { state } = useAuth();
  if (state.status !== 'signed-in') {
    return <View pointerEvents="none" style={{ width: CONTROL_SIZE }} />;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open sky view"
      onPress={() => router.push('/sky')}
      style={({ pressed }) => ({
        width: CONTROL_SIZE,
        height: CONTROL_SIZE,
        borderRadius: CONTROL_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.bgCardHover : colors.bgCard,
        shadowColor: colors.shadow,
        shadowOpacity: 1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      })}
    >
      <SymbolView
        name={{ ios: 'moon.stars', android: 'nightlight' }}
        size={22}
        tintColor={colors.textPrimary}
      />
    </Pressable>
  );
}
