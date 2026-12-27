/** 실제 안내용 방향 수신: 사용자 시작, 만료/화면 회전 무효화, 늦은 권한 응답과 자원 해제를 담당합니다. */
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {cameraHeadingFromReading, type CameraHeading, type CameraHeadingReason} from '../../shared/cameraFacing';
import {normalize, smoothHeading} from '../../shared/cameraPose';
import type {CompassReading} from '../../shared/compass';
import type {Fix} from '../../shared/tracking';

const messages: Record<CameraHeadingReason, string> = {
  relative: '절대 방향을 기다리고 있어요. 지도 안내는 계속 사용할 수 있어요.',
  pose: '휴대폰을 세로로 세워 후면 카메라가 앞을 보게 해 주세요.',
  invalid: '방향 값을 다시 확인하고 있어요.',
  accuracy: '방향 오차가 커서 화살표를 숨겼어요. 주변 지도와 함께 확인해 주세요.',
  position: '정확한 현재 위치를 기다리고 있어요.',
  model: '현재 위치·날짜의 북쪽 보정을 지원하지 않아요.',
};
type SensorConstructor = typeof DeviceOrientationEvent & {requestPermission?: (absolute?: boolean) => Promise<string>};

export function useCameraHeading(position: Fix | null, enabled: boolean) {
  const [active, setActive] = useState(false), [pending, setPending] = useState(false);
  const [sample, setSample] = useState<CameraHeading | null>(null);
  const [notice, setNotice] = useState('방향 맞추기를 켜면 지금 향할 방향을 보여줘요.');
  const latest = useRef(position); latest.current = position;
  const allowed = useRef(enabled); allowed.current = enabled;
  const epoch = useRef(0), cleanup = useRef<(() => void) | null>(null);
  const release = useCallback(() => {epoch.current++; cleanup.current?.(); cleanup.current = null;}, []);
  const stop = useCallback((message = '방향 맞추기를 껐어요.') => {
    release(); setActive(false); setPending(false); setSample(null); setNotice(message);
  }, [release]);

  // 권한 요청은 이 함수를 직접 호출하는 버튼 클릭 안에서만 실행합니다.
  async function start() {
    if (!allowed.current || document.hidden) return;
    release(); setSample(null);
    if (!window.isSecureContext || !window.DeviceOrientationEvent) {
      stop('이 브라우저는 방향 센서를 지원하지 않아요. 지도 안내를 이용해 주세요.'); return;
    }
    const token = epoch.current;
    setActive(true); setPending(true); setNotice('방향 센서 권한을 확인하고 있어요.');
    try {
      const constructor = window.DeviceOrientationEvent as SensorConstructor;
      const permission = constructor.requestPermission ? await constructor.requestPermission(true) : 'granted';
      if (token !== epoch.current || !allowed.current || document.hidden) return;
      if (permission !== 'granted') {
        stop('방향 센서 권한이 꺼져 있어요. 사이트 설정을 확인한 뒤 다시 켜 주세요.'); return;
      }
      setPending(false); setNotice('절대 방향을 기다리고 있어요. 휴대폰을 세워 주세요.');
      let previous: number | null = null, previousAt = 0, lastAbsoluteAt = -Infinity;
      let expiry: ReturnType<typeof setTimeout> | null = null;
      const invalidate = (message: string) => {
        previous = null; setSample(null); setNotice(message);
      };
      const arm = (ms: number) => {
        if (expiry) clearTimeout(expiry);
        expiry = setTimeout(() => {
          if (token === epoch.current) invalidate('방향 수신이 멈춰 화살표를 숨겼어요. 다시 수신되면 표시해요.');
        }, ms);
      };
      const receive = (event: Event) => {
        if (token !== epoch.current || !allowed.current || document.hidden) return;
        const reading = event as unknown as CompassReading;
        // 상대 이벤트는 마지막 절대 방향을 덮어쓰거나 만료 타이머를 연장하지 않습니다.
        if (reading.absolute !== true) {
          if (lastAbsoluteAt === -Infinity) setNotice(messages.relative);
          return;
        }
        const at = performance.now();
        const age = event.timeStamp > 1e12 ? Date.now() - event.timeStamp : at - event.timeStamp;
        if (!Number.isFinite(age) || age < -1 || age > 1000) {
          invalidate('오래된 방향 값은 사용하지 않아요.'); return;
        }
        const angle = screen.orientation?.angle ?? (window as Window & {orientation?: number}).orientation ?? NaN;
        const result = cameraHeadingFromReading(reading, latest.current, angle, Date.now());
        if (!result.sample) {invalidate(messages[result.reason]); return;}
        // 방향을 돌릴 때 이전 화살표가 반대쪽에 남지 않도록 큰 회전은 즉시 반영합니다.
        const difference = previous === null ? 0 : normalize(result.sample.degrees - previous + 180) - 180;
        const smoothed = Math.abs(difference) > 45 ? result.sample.degrees :
          smoothHeading(previous, result.sample.degrees, (at - previousAt) / 1000);
        previous = smoothed; previousAt = at; lastAbsoluteAt = at;
        setSample({...result.sample, degrees: normalize(smoothed)});
        setNotice(result.sample.accuracy === null ? '방향 정확도 미확인 · 지도와 함께 확인하세요.' : '나침반 방향을 기준으로 안내해요.');
        arm(1000);
      };
      const rotate = () => invalidate(messages.pose);
      window.addEventListener('deviceorientation', receive);
      window.addEventListener('deviceorientationabsolute', receive);
      window.addEventListener('orientationchange', rotate);
      screen.orientation?.addEventListener('change', rotate);
      cleanup.current = () => {
        if (expiry) clearTimeout(expiry);
        window.removeEventListener('deviceorientation', receive);
        window.removeEventListener('deviceorientationabsolute', receive);
        window.removeEventListener('orientationchange', rotate);
        screen.orientation?.removeEventListener('change', rotate);
      };
      arm(5000);
    } catch {
      if (token === epoch.current) stop('방향 센서를 켜지 못했어요. 사이트 권한을 확인한 뒤 다시 켜 주세요.');
    }
  }
  useLayoutEffect(() => {if (!enabled) stop();}, [enabled, stop]);
  useEffect(() => {
    const hide = () => {if (document.hidden) stop('화면이 숨겨져 방향 맞추기를 껐어요.');};
    const leave = () => stop('화면을 떠나 방향 맞추기를 껐어요.');
    document.addEventListener('visibilitychange', hide); window.addEventListener('pagehide', leave);
    return () => {release(); document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', leave);};
  }, [release, stop]);
  return {active, pending, sample, notice, start, stop};
}
