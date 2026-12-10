/// <reference types="jest" />
import * as React from 'react';
import { createRoot } from 'test-renderer';

let mockContainer: unknown;
jest.mock('expo-router', () => ({ useNavigationContainerRef: () => mockContainer }));
// The root stack showing `name` over the tabs, as the router opens a link to it.
const at = (name: string, params?: object) => ({
  key: 'navigator:root',
  index: 1,
  routes: [{ name: '(tabs)' }, { name, params }],
});
const map = { key: 'navigator:root', index: 0, routes: [{ name: '(tabs)' }] };
const signInLink = at('auth/link/[token]', { token: 'abc' });
const reset = (payload: object) => ({ type: 'RESET', payload, target: 'navigator:root' });
// Each test is a new JS runtime: the hook's module loads afresh, with nothing kept.
let useKeep: () => void;
beforeEach(() =>
  jest.isolateModules(() => {
    jest.doMock('react', () => React);
    useKeep = jest.requireActual('../keptScreen').useKeepScreenAcrossRemount;
  }),
);

// Mounts the app with its navigation container at `state` (none yet when undefined); `go` moves
// that container on.
function mount(state: object | undefined) {
  const app = {
    isReady: () => state !== undefined,
    getRootState: () => state,
    dispatchSync: jest.fn(),
    addListener: jest.fn(),
  };
  mockContainer = app;
  React.act(() => createRoot().render(React.createElement(() => (useKeep(), null))));
  return { app, go: (next: object) => ((state = next), app.addListener.mock.calls[0][1]()) };
}

it('opens a cold start where it was launched', () => {
  expect(mount(at('notifications')).app.dispatchSync).not.toHaveBeenCalled();
});

it('puts back the screen the app was on when it mounts again on the same launch link', () => {
  mount(signInLink).go(at('account/alerts'));
  expect(mount(signInLink).app.dispatchSync).toHaveBeenCalledWith(reset(at('account/alerts')));
});

it('opens a new launch link over the kept screen and keeps the screen from there', () => {
  mount(map).go(at('account/alerts'));
  const second = mount(signInLink);
  expect(second.app.dispatchSync).not.toHaveBeenCalled();
  second.go(at('nodes/[id]', { id: '5' }));
  const third = mount(signInLink).app.dispatchSync;
  expect(third).toHaveBeenCalledWith(reset(at('nodes/[id]', { id: '5' })));
});

it('puts back the screen under a one-time link screen instead of the link screen', () => {
  mount(signInLink);
  expect(mount(signInLink).app.dispatchSync).toHaveBeenCalledWith(reset(map));
});

it('mounts without a navigation container yet without failing', () => {
  mount(map).go(at('account/alerts'));
  expect(() => mount(undefined)).not.toThrow();
});
