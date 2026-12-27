/**
 * 카메라 연결: 사용자 요청으로 영상을 열고 권한·오류·닫기·화면 이탈 시 스트림 해제를 처리합니다. 영상을 저장하거나 전송하지 않습니다.
 */
import { Icon } from "./ui";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// ── 01. 첫 안내 확인 여부와 오류 문구 ──────────────────────────
const cameraIntroKey = "gilbit.camera-route-intro.v1";
function needsCameraIntro() {
  // 확인 여부만 저장합니다. 영상·좌표·센서 값은 저장하지 않으며 저장소 차단 시에도 카메라는 사용합니다.
  try {
    return localStorage.getItem(cameraIntroKey) !== "1";
  } catch {
    return true;
  }
}

function cameraError(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "카메라 권한이 꺼져 있어요. 브라우저의 사이트 설정에서 카메라를 허용한 뒤 다시 시도해 주세요.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "사용할 수 있는 카메라가 없어요. 카메라 연결을 확인해 주세요.";
  if (name === "NotReadableError")
    return "카메라를 사용할 수 없어요. 다른 앱에서 사용 중인지 확인해 주세요.";
  return "카메라 화면을 열지 못했어요. 잠시 후 다시 시도해 주세요.";
}
export function CameraPreview({
  onMap,
  live = false,
  overlay,
  onPlayingChange,
  overlayRoot,
  onOpenChange,
  closeSignal,
  launcherRoot,
}: {
  onMap: () => void;
  launcherRoot?: HTMLElement | null;
  live?: boolean;
  overlay?: ReactNode;
  onPlayingChange?: (playing: boolean) => void;
  closeSignal?: number;
  overlayRoot?: HTMLElement | null;
  onOpenChange?: (open: boolean) => void;
}) {
  // ── 02. 카메라 상태와 화면 요소 ──────────────────────────
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "pending" | "playing" | "error">("idle");
  const [error, setError] = useState("");
  const [showIntro, setShowIntro] = useState(needsCameraIntro);
  function acknowledgeIntro() {
    setShowIntro(false);
    try {
      localStorage.setItem(cameraIntroKey, "1");
    } catch {
      /* 저장할 수 없으면 현재 화면에서만 확인 상태를 유지합니다. */
    }
  }

  // ── 03. 부모 화면 알림과 초점 복귀 ──────────────────────────
  const notify = useRef(onPlayingChange);
  notify.current = onPlayingChange;
  useEffect(() => {
    notify.current?.(state === "playing" && open);
  }, [state, open]);
  const openNotice = useRef(onOpenChange);
  openNotice.current = onOpenChange;
  const panel = useRef<HTMLElement>(null),
    launch = useRef<HTMLButtonElement>(null),
    help = useRef<HTMLDialogElement>(null),
    info = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    openNotice.current?.(open);
    return () => {
      if (open) openNotice.current?.(false);
    };
  }, [open]);
  // 지도 본문의 inert 해제 렌더가 끝난 뒤 실행 버튼으로 초점을 돌립니다.
  useEffect(() => {
    let frame = 0;
    if (live && open) panel.current?.focus();
    else if (live && wasOpen.current) frame = requestAnimationFrame(() => launch.current?.focus());
    wasOpen.current = open;
    return () => cancelAnimationFrame(frame);
  }, [open, live]);

  // ── 04. 영상 자원·닫기·화면 이탈 정리 ──────────────────────────
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const version = useRef(0);
  // 카메라 트랙을 모두 끄고 요청 버전을 바꿔 늦게 허용된 영상도 사용하지 못하게 합니다.
  function release() {
    notify.current?.(false);
    version.current++;
    stream.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => {
    if (closeSignal) close();
  }, [closeSignal]);
  // 카메라와 정보창만 닫습니다. GPS 안내를 종료하는 처리는 여기서 하지 않습니다.
  function close() {
    help.current?.close();
    release();
    setOpen(false);
    setState("idle");
    setError("");
  }
  useEffect(() => {
    const pause = () => {
      help.current?.close();
      release();
      setState("idle");
      setError("화면을 벗어나 카메라를 껐어요. 다시 켜려면 버튼을 눌러 주세요.");
    };
    const visibility = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pause);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pause);
      release();
    };
  }, []);

  // ── 05. 사용자 요청으로 카메라 연결 ──────────────────────────
  // 버튼을 누른 경우에만 후면 카메라를 요청합니다. 마이크는 요청하지 않습니다.
  async function start() {
    release();
    const request = version.current;
    setOpen(true);
    setError("");
    setState("pending");
    if (!window.isSecureContext) {
      setError("카메라는 HTTPS 주소 또는 이 기기의 localhost에서 사용할 수 있어요.");
      setState("error");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("이 브라우저는 카메라 연결을 지원하지 않아요. 최신 브라우저에서 열어 주세요.");
      setState("error");
      return;
    }
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (request !== version.current) {
        next.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = next;
      next.getVideoTracks().forEach((track) => {
        track.onended = () => {
          release();
          setState("error");
          setError("카메라 연결이 끊겼어요. 다시 켜 주세요.");
        };
      });
      if (!video.current) throw new Error("Video unavailable");
      video.current.srcObject = next;
      await video.current.play();
      if (request === version.current) setState("playing");
    } catch (e) {
      if (request === version.current) {
        release();
        setError(cameraError(e));
        setState("error");
      }
    }
  }

  // ── 06. 영상·권한 안내·지도 복귀 UI ──────────────────────────
  const preview = open ? (
    <section
      ref={panel}
      tabIndex={-1}
      className={`real-camera ${live ? "real-camera-live" : ""}`}
      aria-label="실제 카메라 미리보기"
    >
      <video ref={video} autoPlay muted playsInline aria-label="실시간 카메라 영상" />
      {!live && (
        <div className="real-camera-label">
          <strong>실제 카메라 · 미리보기</strong>
          <p>방향 추적 준비 중 · 화살표 안내는 표시하지 않아요.</p>
        </div>
      )}
      {state === "playing" && overlay}
      {live && state === "playing" && showIntro && (
        <aside className="camera-first-guide" aria-label="처음 사용하는 카메라 안내" role="note">
          <p>영상 위에 다음 이동 안내를 보여드려요. 방향은 지도와 함께 확인하세요.</p>
          <button className="text-button" onClick={acknowledgeIntro}>
            확인했어요
          </button>
        </aside>
      )}
      {state !== "playing" && (
        <div className="camera-permission">
          <h2>{state === "pending" ? "카메라 권한을 확인해 주세요" : "카메라를 켜 주세요"}</h2>
          <p role={error ? "alert" : "status"}>
            {error || "브라우저의 카메라 허용을 선택하면 화면이 나타나요."}
          </p>
          {state !== "pending" && (
            <button className="primary" onClick={() => void start()}>
              카메라 다시 켜기
            </button>
          )}
          <button className="secondary" onClick={close}>
            {state === "pending" ? "요청 취소" : live ? "안내로 돌아가기" : "시안으로 돌아가기"}
          </button>
        </div>
      )}
      {live ? (
        <>
          <div className="camera-live-controls">
            <button
              ref={info}
              className="camera-info-button icon-button"
              aria-label="카메라 안내 정보"
              onClick={() => help.current?.showModal()}
            >
              <span aria-hidden="true">ⓘ</span>
            </button>
            <button
              className="camera-map-button"
              onClick={() => {
                close();
                onMap();
              }}
            >
              <Icon name="map" size={20} />
              지도 보기
            </button>
          </div>
          <dialog ref={help} className="camera-help" aria-label="카메라 안내 정보">
            <div className="dialog-inner">
              <h2>카메라 안내 정보</h2>
              <p>
                작은 카드는 GPS 경로의 다음 행동을 알려줘요. 방향 맞추기를 켜면 휴대폰
                후면 카메라가 향하는 방향과 다음 보행 구간을 비교해 큰 화살표를 보여줘요.
              </p>
              <p>휴대폰을 세로로 세워 사용하세요. 방향 정확도가 제공되지 않으면 미확인으로 표시해요.
                센서가 끊기거나 위치가 부정확하면 화살표를 숨겨요. 실제 도로에 고정된 AR은 아니에요.</p>
              <p>안전한 곳에 멈춰 확인하세요. 영상은 저장하거나 전송하지 않아요.</p>
              <button
                className="primary"
                onClick={() => {
                  help.current?.close();
                  info.current?.focus();
                }}
              >
                닫기
              </button>
            </div>
          </dialog>
        </>
      ) : (
        <div className="real-camera-controls">
          <p>
            안전한 곳에 멈춰 확인하세요.
            <br />
            영상은 저장하거나 전송하지 않아요.
          </p>
          <button className="secondary" onClick={close}>
            카메라 끄기
          </button>
          <button
            className="secondary"
            onClick={() => {
              close();
              onMap();
            }}
          >
            지도 보기
          </button>
        </div>
      )}
    </section>
  ) : null;
  const launcher = !open && (
    <button
      ref={launch}
      className="secondary camera-launch"
      aria-label="실제 카메라 켜기"
      onClick={() => void start()}
    >
      {live ? (
        <>
          <Icon name="camera" />
          {launcherRoot ? "카메라로 보기" : "카메라 안내"}
        </>
      ) : (
        "실제 카메라 켜기"
      )}
    </button>
  );
  // 지도 버튼만 별도 위치에 표시하고 카메라 세션은 기존 컴포넌트에서 유지합니다.
  return (
    <>
      {launcherRoot ? createPortal(launcher, launcherRoot) : launcher}
      {live && overlayRoot ? createPortal(preview, overlayRoot) : preview}
    </>
  );
}
