// The background location task is defined first: Android can start the app with no screen to
// hand it a location, and expo-router loads src/app only when it renders one.
import './src/features/alerts/background/task';
import 'expo-router/entry';
