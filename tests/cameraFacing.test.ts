import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cameraFacing, cameraHeadingFromReading, type CameraHeading} from '../shared/cameraFacing';
import {magneticDeclination} from '../shared/compass';
import {distanceBetween, type WalkingRoute} from '../shared/navigation';
import {initialProgress} from '../shared/tracking';

const now = Date.parse('2026-12-27T02:49:00Z');
const position = {lat: 37.5665, lng: 126.978, accuracy: 5, timestamp: now};
const corner = {lat: 37.567, lng: 126.978};
const route: WalkingRoute = {segments: [[position, corner, {lat: 37.567, lng: 126.979}]],
  steps: [], distanceMeters: 999, durationSeconds: 120};
const progress = {...initialProgress(), position, timestamp: now};
const heading = (degrees: number): CameraHeading => ({degrees, timestamp: now, accuracy: null});

test('실기기 제공 세 자세를 계산하고 오차 미제공을 그대로 보존한다', () => {
  const declination = magneticDeclination(position, now)!;
  for (const [alpha, beta, gamma, expected] of [[34.5,83.2,.3,325.2],[301,79.4,-2.2,61.2],[219.5,77.4,1.5,139]]) {
    const result = cameraHeadingFromReading({alpha,beta,gamma,absolute:true}, position, 0, now);
    assert.ok(result.sample);
    assert.ok(Math.abs(result.sample.degrees - (expected + declination)) < .15);
    assert.equal(result.sample.accuracy, null);
  }
});

test('자북→진북 부호·상대/누락 자세·큰 오차·가로 화면·모델 만료 처리', () => {
  const reading = {alpha:0,beta:90,gamma:0,absolute:true};
  const value = cameraHeadingFromReading(reading, position, 0, now).sample!;
  assert.ok(Math.abs(value.degrees - (360 + magneticDeclination(position, now)!)) < 1e-8);
  for (const bad of [{absolute:false},{alpha:null},{alpha:NaN},{beta:0},{beta:-90},{gamma:NaN},
    {webkitCompassAccuracy:-1},{webkitCompassAccuracy:25}])
    assert.equal(cameraHeadingFromReading({...reading,...bad}, position, 0, now).sample, null);
  for (const angle of [90,180,270,NaN])
    assert.equal(cameraHeadingFromReading(reading, position, angle, now).sample, null);
  const future = Date.parse('2040-01-01');
  assert.equal(cameraHeadingFromReading(reading, {...position,timestamp:future},0,future).reason,'model');
});

test('정지 위치에서도 네 방향 비교·360 경계·오차 미확인 표시 계약', () => {
  for (const [degrees,state] of [[0,'forward'],[90,'left'],[180,'opposite'],[270,'right'],[359,'forward']] as const) {
    const result = cameraFacing(route,progress,position,heading(degrees),true,now);
    assert.equal(result.state,state);
    assert.ok('approximate' in result && result.approximate);
  }
  const known = cameraFacing(route,progress,position,{...heading(0),accuracy:5},true,now);
  assert.ok(known.state !== 'unknown' && !known.approximate);
  assert.equal(cameraFacing(route,progress,position,{...heading(25),accuracy:5},true,now).state,'unknown');
});

test('회전 지점에서는 목적지 직선이 아닌 나가는 보행 구간으로 바뀐다', () => {
  const next = {...progress, along:distanceBetween(position,corner), position:corner};
  assert.equal(cameraFacing(route,progress,position,heading(0),true,now).state,'forward');
  assert.equal(cameraFacing(route,next,{...position,...corner},heading(0),true,now).state,'right');
  assert.equal(cameraFacing(route,next,{...position,...corner},heading(90),true,now).state,'forward');
});

test('GPS·방위 만료/미수신·낮은 정확도·이탈·도착·중지 모두 화살표 보류', () => {
  const compare = (p=progress, fix:typeof position|null=position, sample:CameraHeading|null=heading(0), active=true) =>
    cameraFacing(route,p,fix,sample,active,now).state;
  for (const fix of [null,{...position,accuracy:45},{...position,timestamp:now-10001},{...position,timestamp:now+1}])
    assert.equal(compare(progress,fix),'unknown');
  for (const sample of [null,{...heading(0),timestamp:now-1001},{...heading(0),degrees:NaN},
    {...heading(0),degrees:-1},{...heading(0),degrees:360},
    {...heading(0),accuracy:50}]) assert.equal(compare(progress,position,sample),'unknown');
  for (const p of [{...progress,rejected:true},{...progress,offRoute:true},{...progress,arrived:true},
    {...progress,timestamp:now-10001}]) assert.equal(compare(p),'unknown');
  assert.equal(compare(progress,position,heading(0),false),'unknown');
});
