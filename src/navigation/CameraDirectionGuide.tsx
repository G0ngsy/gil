/** 카메라의 큰 방향 맞추기 화살표입니다. 작은 경로 회전 카드와 별도로 표시합니다. */
import {useEffect, useState} from 'react';
import {cameraFacing} from '../../shared/cameraFacing';
import type {WalkingRoute} from '../../shared/navigation';
import type {Fix, Progress} from '../../shared/tracking';
import {useCameraHeading} from './useCameraHeading';

export function CameraDirectionGuide({route, progress, position, active}: {
  route: WalkingRoute; progress: Progress; position: Fix | null; active: boolean;
}) {
  const sensor = useCameraHeading(position, active && !progress.arrived);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!sensor.active) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [sensor.active]);
  const facing = cameraFacing(route, progress, position, sensor.active ? sensor.sample : null,
    active, Math.max(now, Date.now()));
  const reason = facing.state === 'unknown' ? facing.reason : null;
  const title = facing.state === 'forward' ? '이 방향으로 이동하세요' :
    facing.state === 'opposite' ? '뒤로 돌아 방향을 맞춰 주세요' :
    facing.state === 'left' ? '왼쪽으로 방향을 맞춰 주세요' :
    facing.state === 'right' ? '오른쪽으로 방향을 맞춰 주세요' :
    reason === 'arrived' ? '주변 출입구를 확인해 주세요' :
    reason === 'off-route' ? '지도에서 새 경로를 확인해 주세요' :
    reason === 'position' || reason === 'inactive' ? '정확한 위치 안내를 기다려 주세요' :
    reason === 'route' ? '지도에서 다음 구간을 확인해 주세요' :
    reason === 'boundary' ? '방향을 천천히 다시 확인해 주세요' : sensor.notice;
  return <section className="camera-direction-panel" aria-label="카메라 방향 맞추기"
    data-facing={facing.state}>
    <span className="camera-direction-basis">지금 향할 방향 · 휴대폰 카메라 기준</span>
    {sensor.active && facing.state !== 'unknown' && <div className="camera-direction-arrow"
      data-testid="camera-direction-arrow" style={{transform: `rotate(${facing.delta}deg)`}}>
      <svg width="72" height="90" viewBox="0 0 72 90" aria-hidden="true">
        <path d="M36 5 65 37H46v47H26V37H7Z" fill="currentColor" stroke="#fffdf9" strokeWidth="3" strokeLinejoin="round"/>
      </svg>
    </div>}
    {sensor.active && <p className="camera-direction-title" role="status">{title}</p>}
    {sensor.active && sensor.sample && <p className="camera-direction-quality">
      {sensor.sample.accuracy === null ? '방향 정확도 미확인 · 지도와 함께 확인하세요.' : '나침반 기준 · 주변 지도와 함께 확인하세요.'}
    </p>}
    {!sensor.active && <p className="camera-direction-quality">{sensor.notice}</p>}
    {sensor.active ? <button className="text-button" onClick={() => sensor.stop()}>
      {sensor.pending ? '방향 요청 취소' : '방향 맞추기 끄기'}
    </button> : <button className="secondary" disabled={!active || progress.arrived}
      onClick={() => void sensor.start()}>방향 맞추기 켜기</button>}
  </section>;
}
