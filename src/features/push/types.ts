export type PushPermission =
  | { status: 'checking' }
  | { status: 'undetermined' }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'granted' };

export interface Push {
  /** false when this build has no EAS project id: push isn't set up in this build. */
  available: boolean;
  permission: PushPermission;
  /**
   * Creates the Android channel if needed, asks the OS, updates `permission`, registers the token
   * when allowed. Never rejects; resolves to the new permission.
   */
  request(): Promise<PushPermission>;
  /** Opens this app's page in the system settings (Linking.openSettings from react-native). Never rejects. */
  openSettings(): void;
}
