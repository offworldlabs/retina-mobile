/// <reference types="jest" />
import { declutter } from '../declutter';

const bounds = { width: 200, height: 100 };
const box = (id: string, x: number, y: number, priority: number, width = 60, height = 20) => ({
  id,
  x,
  y,
  width,
  height,
  priority,
});

test('moves the lower priority label down by its own height and keeps the input order', () => {
  expect(declutter([box('low', 50, 40, 1), box('high', 70, 40, 5)], bounds)).toEqual([
    { id: 'low', x: 50, y: 60, shown: true },
    { id: 'high', x: 70, y: 40, shown: true },
  ]);
});

test('hides the labels that find no place and breaks priority ties by input order', () => {
  const priorities = [1, 3, 3, 2, 3, 1];
  const boxes = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => box(id, 70, 40, priorities[i]));
  expect(declutter(boxes, bounds)).toEqual([
    { id: 'a', x: 70, y: 0, shown: true },
    { id: 'b', x: 70, y: 40, shown: true },
    { id: 'c', x: 70, y: 60, shown: true },
    { id: 'd', x: 70, y: 20, shown: true },
    { id: 'e', x: 70, y: 80, shown: true },
    { id: 'f', x: 70, y: 40, shown: false },
  ]);
});

test('clamps a label that starts partly outside the bounds back inside them', () => {
  const boxes = [box('left', -10, -5, 1), box('corner', 190, 90, 1), box('wide', 30, 50, 1, 250)];
  expect(declutter(boxes, bounds)).toEqual([
    { id: 'left', x: 0, y: 0, shown: true },
    { id: 'corner', x: 140, y: 80, shown: true },
    { id: 'wide', x: 0, y: 50, shown: true },
  ]);
});

test('moves a label up when the places below it leave the bounds', () => {
  expect(declutter([box('upper', 70, 60, 2), box('lower', 70, 70, 1)], bounds)).toEqual([
    { id: 'upper', x: 70, y: 60, shown: true },
    { id: 'lower', x: 70, y: 30, shown: true },
  ]);
});
