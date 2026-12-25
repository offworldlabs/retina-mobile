import { Linking, View } from 'react-native';

import { Button } from '@/components';
import { Notice } from '@/features/network/Notice';
import { useTheme } from '@/theme';
import type { CameraAccessState } from './useCameraAccess';
import type { ObserverStatus } from './useObserver';

export type SkyNotesProps = {
  planesNote: string | null;
  /** One note per body source that has one, such as satellites that failed to load. */
  bodyNotes: readonly { source: string; text: string }[];
  objectNote: string | null;
  location: ObserverStatus;
  onRequestLocation: () => void;
  camera: CameraAccessState;
  onRequestCamera: () => void;
  calibration: boolean;
};

function openSettings() {
  void Linking.openSettings();
}

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button label={label} variant="secondary" accessibilityLabel={label} onPress={onPress} />;
}

export function SkyNotes({
  planesNote,
  bodyNotes,
  objectNote,
  location,
  onRequestLocation,
  camera,
  onRequestCamera,
  calibration,
}: SkyNotesProps) {
  const { spacing } = useTheme();
  const items: React.ReactNode[] = [];

  if (location === 'denied' || location === 'blocked') {
    items.push(
      <Notice
        key="location"
        text="Allow location to see aircraft and the object."
        tone="warning"
      />,
      location === 'denied' ? (
        <Action key="location-action" label="Allow location" onPress={onRequestLocation} />
      ) : (
        <Action key="location-action" label="Open settings" onPress={openSettings} />
      ),
    );
  } else if (location === 'unavailable') {
    items.push(
      <Notice key="location" text="Could not get your location." tone="warning" />,
      <Action key="location-action" label="Try again" onPress={onRequestLocation} />,
    );
  }

  if (camera === 'denied' || camera === 'blocked' || camera === 'unavailable') {
    items.push(<Notice key="camera" text="Camera is off. Showing a dark sky." tone="warning" />);
    if (camera === 'denied') {
      items.push(<Action key="camera-action" label="Allow camera" onPress={onRequestCamera} />);
    } else if (camera === 'blocked') {
      items.push(<Action key="camera-action" label="Open settings" onPress={openSettings} />);
    }
  }

  if (planesNote !== null) items.push(<Notice key="planes" text={planesNote} />);
  for (const note of bodyNotes) {
    items.push(<Notice key={`body-${note.source}`} text={note.text} />);
  }
  if (objectNote !== null) items.push(<Notice key="object" text={objectNote} />);
  if (calibration) {
    items.push(
      <Notice key="calibration" text="Move your phone in a figure eight to improve the compass" />,
    );
  }

  if (items.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={{ gap: spacing.md }}>
      {items}
    </View>
  );
}
