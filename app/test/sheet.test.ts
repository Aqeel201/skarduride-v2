// Slide-up sheet rules (OTA UI polish): node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoOpenOnRequests, rideSheetDefaultOpen, sheetSnap } from '../src/components/sheetLogic.ts';

test('drag release: flick wins, otherwise nearest end', () => {
  assert.equal(sheetSnap(10, 300, -1), true);    // flick up from almost closed
  assert.equal(sheetSnap(290, 300, 1), false);   // flick down from almost open
  assert.equal(sheetSnap(200, 300, 0), true);
  assert.equal(sheetSnap(100, 300, 0.1), false);
  assert.equal(sheetSnap(150, 0, -2), false);    // nothing to open
});

test('captain sheet opens by itself only when requests go up', () => {
  assert.equal(autoOpenOnRequests(0, 1), true);
  assert.equal(autoOpenOnRequests(1, 2), true);
  assert.equal(autoOpenOnRequests(2, 2), false);
  assert.equal(autoOpenOnRequests(2, 1), false);
  assert.equal(autoOpenOnRequests(1, 0), false);
});

test('rider ride sheet: open while searching, compact once a captain comes', () => {
  assert.equal(rideSheetDefaultOpen('searching'), true);
  for (const s of ['accepted', 'arriving', 'ontrip']) assert.equal(rideSheetDefaultOpen(s), false);
});
