/// <reference types="jest" />
import { HttpError } from '@/api/errors';

import { createLiveSharer, SHARING_LIMITS, type LiveFix } from '../sharing';

const START = 1_800_000_000_000;
const HOME = { lat: 10, lon: 20 };
// 0.001 degrees of latitude is about 111 m, 0.0002 about 22 m.
const FAR = { lat: 10.001, lon: 20 };
const NEAR = { lat: 10.0002, lon: 20 };

function setup() {
  let clock = START;
  const send = jest.fn<Promise<void>, [unknown]>(async () => undefined);
  const onHalt = jest.fn();
  const sharer = createLiveSharer({ send, onHalt, now: () => clock });
  const fix = (where = HOME): LiveFix => ({ ...where, accuracyM: 5, observedAtMs: clock });
  const advance = (ms: number) => {
    clock += ms;
  };
  return { send, onHalt, sharer, fix, advance };
}

test('sends the first fix at once, then only after the gap, a real move or the heartbeat', async () => {
  const { send, sharer, fix, advance } = setup();
  await sharer.offer(fix());
  expect(send).toHaveBeenLastCalledWith({
    ...HOME,
    accuracyM: 5,
    observedAt: START / 1000,
  });

  advance(10_000);
  await sharer.offer(fix(FAR));
  advance(SHARING_LIMITS.MIN_SEND_GAP_MS);
  await sharer.offer(fix(NEAR));
  expect(send).toHaveBeenCalledTimes(1);

  await sharer.offer(fix(FAR));
  expect(send).toHaveBeenCalledTimes(2);

  advance(SHARING_LIMITS.HEARTBEAT_MS - 1);
  await sharer.offer(fix(FAR));
  expect(send).toHaveBeenCalledTimes(2);
  advance(1);
  await sharer.offer(fix(FAR));
  expect(send).toHaveBeenCalledTimes(3);
});

test('holds the next fix once 1000 sends are made, until the first of them is a day old', async () => {
  const { send, sharer, fix, advance } = setup();
  for (let i = 0; i < 1000; i++) {
    await sharer.offer(fix(i % 2 ? FAR : HOME));
    advance(30_000);
  }
  expect(send).toHaveBeenCalledTimes(1000);

  advance(86_400_000 - 30_000_000 - 1);
  await sharer.offer(fix(HOME));
  expect(send).toHaveBeenCalledTimes(1000);
  advance(1);
  await sharer.offer(fix(HOME));
  expect(send).toHaveBeenCalledTimes(1001);
});

test('stops sending and says so after a 409, until the session is reset', async () => {
  const { send, onHalt, sharer, fix, advance } = setup();
  send.mockRejectedValueOnce(new HttpError(409, null));
  await sharer.offer(fix());
  expect(onHalt).toHaveBeenCalledWith('conflict');

  advance(SHARING_LIMITS.HEARTBEAT_MS);
  await sharer.offer(fix(FAR));
  expect(send).toHaveBeenCalledTimes(1);

  sharer.reset();
  await sharer.offer(fix());
  expect(send).toHaveBeenCalledTimes(2);
});

test('pauses for the Retry-After of a 429 and then sends again', async () => {
  const { send, sharer, fix, advance } = setup();
  send.mockRejectedValueOnce(new HttpError(429, null, 90_000));
  await sharer.offer(fix());

  advance(89_000);
  await sharer.offer(fix());
  expect(send).toHaveBeenCalledTimes(1);

  advance(1000);
  await sharer.offer(fix());
  expect(send).toHaveBeenCalledTimes(2);
});

test('sends again an hour after the clock is put back a day, though a send and a 429 were dated by it', async () => {
  const { send, sharer, fix, advance } = setup();
  advance(86_400_000);
  await sharer.offer(fix());
  advance(30_000);
  send.mockRejectedValueOnce(new HttpError(429, null, 3_600_000));
  await sharer.offer(fix(FAR));
  expect(send).toHaveBeenCalledTimes(2);

  advance(-86_430_000);
  await sharer.offer(fix());
  expect(send).toHaveBeenCalledTimes(2);
  advance(3_600_000);
  await sharer.offer(fix());
  expect(send).toHaveBeenCalledTimes(3);
});
