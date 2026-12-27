/** 실제 카메라 방향 안내: 절대 센서 자세를 진북으로 환산하고 현재 보행 구간과 비교합니다. */
import {cameraPose, normalize} from './cameraPose';
import {magneticDeclination, type CompassReading} from './compass';
import {routeBearingAt, type Facing} from './facing';
import {isCoordinate, type WalkingRoute} from './navigation';
import type {Fix, Progress} from './tracking';

export interface CameraHeading {
  degrees: number;
  timestamp: number;
  // 표준 이벤트에는 정확도 필드가 없습니다. null을 임의의 정확도 수치로 바꾸지 않습니다.
  accuracy: number | null;
}
export type CameraHeadingReason = 'relative' | 'pose' | 'invalid' | 'accuracy' | 'position' | 'model';
export type CameraHeadingReading = {sample: CameraHeading; reason: null} |
  {sample: null; reason: CameraHeadingReason};

export function freshCameraPosition(position: Fix | null, now: number): position is Fix {
  return Boolean(position && isCoordinate(position) && Number.isFinite(now) &&
    Number.isFinite(position.timestamp) && position.timestamp >= 0 &&
    position.timestamp <= now && now - position.timestamp <= 10000 &&
    Number.isFinite(position.accuracy) && position.accuracy >= 0 && position.accuracy <= 30);
}

/** 표준 절대 자세의 자북 기준을 WMM으로 보정합니다. 실제 브라우저의 북쪽 일치는 현장 대조 대상입니다. */
export function cameraHeadingFromReading(
  reading: CompassReading, position: Fix | null, screenAngle: number, now: number,
): CameraHeadingReading {
  const fail = (reason: CameraHeadingReason): CameraHeadingReading => ({sample: null, reason});
  if (!freshCameraPosition(position, now)) return fail('position');
  // 첫 실제 연결은 사용자가 확인한 세로/세워 든 후면 카메라 자세를 지원합니다.
  if (screenAngle !== 0 || reading.beta === null || reading.beta < 30 || reading.beta > 150)
    return fail('pose');
  if (reading.absolute !== true) return fail('relative');
  const pose = cameraPose(reading.alpha, reading.beta, reading.gamma);
  if (!pose) return fail('invalid');
  if (pose.heading === null || pose.horiz < 0.5) return fail('pose');
  const accuracy = reading.webkitCompassAccuracy ?? null;
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 20))
    return fail('accuracy');
  const declination = magneticDeclination(position, now);
  if (declination === null) return fail('model');
  return {sample: {degrees: normalize(pose.heading + declination), timestamp: now, accuracy}, reason: null};
}

export type CameraFacingResult =
  {state: Exclude<Facing, 'unknown'>; delta: number; approximate: boolean} |
  {state: 'unknown'; reason: 'inactive' | 'arrived' | 'off-route' | 'position' | 'route' | 'heading' | 'boundary'};

/** 목적지 직선 대신 진행 지점의 다음 보행 선분을 사용합니다. 위치/센서 만료는 별개로 검사합니다. */
export function cameraFacing(
  route: WalkingRoute, progress: Progress, position: Fix | null,
  heading: CameraHeading | null, active: boolean, now: number,
): CameraFacingResult {
  const fail = (reason: Extract<CameraFacingResult, {state: 'unknown'}>['reason']): CameraFacingResult =>
    ({state: 'unknown', reason});
  if (progress.arrived) return fail('arrived');
  if (!active) return fail('inactive');
  if (progress.offRoute) return fail('off-route');
  if (!freshCameraPosition(position, now) || !progress.position || progress.rejected ||
    !Number.isFinite(progress.timestamp) || progress.timestamp > now || now - progress.timestamp > 10000)
    return fail('position');
  const bearing = routeBearingAt(route, progress.along);
  if (bearing === null) return fail('route');
  if (!heading || !Number.isFinite(heading.degrees) || heading.degrees < 0 || heading.degrees >= 360 ||
    !Number.isFinite(heading.timestamp) || heading.timestamp < 0 || heading.timestamp > now || now - heading.timestamp > 1000 ||
    (heading.accuracy !== null && (!Number.isFinite(heading.accuracy) || heading.accuracy < 0 || heading.accuracy > 20)))
    return fail('heading');
  const delta = normalize(bearing - heading.degrees + 180) - 180;
  const classify = (angle: number): Exclude<Facing, 'unknown'> =>
    Math.abs(angle) <= 25 ? 'forward' : Math.abs(angle) >= 155 ? 'opposite' : angle > 0 ? 'right' : 'left';
  // 알려진 오차 구간이 문구 경계를 넘으면 확정 문구/화살표를 보류합니다.
  const state = classify(delta);
  if (heading.accuracy !== null && [-heading.accuracy, heading.accuracy].some(
    margin => classify(normalize(delta + margin + 180) - 180) !== state,
  )) return fail('boundary');
  return {state, delta, approximate: heading.accuracy === null};
}
