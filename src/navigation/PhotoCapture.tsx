/** 설치형 웹앱이 외부 카메라 앱으로 이동하지 않도록 길빛 안에서 한 장을 촬영합니다. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../ui";

export function PhotoCapture({
  onPhoto,
  onCancel,
  onManual,
}: {
  onPhoto: (file: File) => void;
  onCancel: () => void;
  onManual: () => void;
}) {
  // ── 01. 촬영 상태와 화면 요소 ──────────────────────────
  const gallery = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    title = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<"pending" | "ready" | "error" | "capturing">("pending");
  const [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  // ── 02. 영상 스트림 정리 ──────────────────────────
  function release() {
    generation.current++;
    stream.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }

  // ── 03. 권한 요청·영상 재생·화면 이탈 ──────────────────────────
  useEffect(() => {
    let cancelled = false;
    const token = ++generation.current;
    title.current?.focus({ preventScroll: true });
    setState("pending");
    setError("");
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
        // 마이크는 요청하지 않습니다. 고해상도 원본의 메모리 부담을 줄이기 위한 권장 크기입니다.
        const next = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (cancelled || generation.current !== token) {
          next.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = next;
        next.getVideoTracks().forEach((track) => {
          track.onended = () => {
            if (cancelled) return;
            release();
            setState("error");
            setError("카메라 연결이 끊겼어요. 다시 켜 주세요.");
          };
        });
        if (!video.current) throw new Error("video");
        video.current.srcObject = next;
        await video.current.play();
        if (!cancelled && generation.current === token) setState("ready");
      } catch (e) {
        if (cancelled || generation.current !== token) return;
        release();
        setState("error");
        setError(
          e instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(e.name)
            ? "기기 또는 브라우저 설정에서 길빛의 카메라 권한을 허용한 뒤 다시 켜 주세요. 사진 선택이나 직접 입력으로도 계속할 수 있어요."
            : "카메라를 열지 못했어요. 다시 시도하거나 사진 선택을 이용해 주세요.",
        );
      }
    }
    void start();
    // 다른 앱/잠금 화면으로 이동하면 카메라를 끄고 자동으로 다시 켜지 않습니다.
    const pause = () => {
      if (cancelled) return;
      release();
      setState("error");
      setError("화면을 벗어나 카메라를 껐어요. 다시 켜 주세요.");
    };
    const hidden = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", pause);
    return () => {
      cancelled = true;
      release();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", pause);
    };
  }, [attempt]);

  // ── 04. 현재 영상을 사진 한 장으로 만들기 ──────────────────────────
  function capture() {
    const source = video.current;
    if (!source || !source.videoWidth || !source.videoHeight || state !== "ready") return;
    setState("capturing");
    const token = generation.current;
    const canvas = document.createElement("canvas");
    // 화면의 잘린 부분 대신 영상 전체를 한 장으로 만들고 다음 화면에서 글자 영역을 선택합니다.
    const ratio = Math.min(1, 2560 / Math.max(source.videoWidth, source.videoHeight));
    canvas.width = Math.round(source.videoWidth * ratio);
    canvas.height = Math.round(source.videoHeight * ratio);
    const context = canvas.getContext("2d");
    if (!context) {
      setState("error");
      setError("사진을 만들지 못했어요. 다시 시도해 주세요.");
      return;
    }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        canvas.width = canvas.height = 0;
        // 뒤로가기/화면 숨김 뒤에 도착한 결과가 사진 화면을 다시 열지 못하게 합니다.
        if (generation.current !== token) return;
        if (!blob) {
          setState("ready");
          setError("사진을 만들지 못했어요. 다시 시도해 주세요.");
          return;
        }
        release();
        onPhoto(new File([blob], "gilbit-photo.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.95,
    );
  }

  // ── 05. 촬영·오류 복구 화면 표시 ──────────────────────────
  return (
    <section className="photo-place photo-capture" aria-label="사진 촬영">
      <h2 ref={title} tabIndex={-1}>
        주변 글자가 보이게 촬영해 주세요
      </h2>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        aria-label="사진 촬영 미리보기"
        style={state === "error" ? { display: "none" } : undefined}
      />
      {state === "pending" && <p role="status">카메라 권한을 확인해 주세요…</p>}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {state === "error" ? (
        <button className="primary" onClick={() => setAttempt((n) => n + 1)}>
          카메라 다시 켜기
        </button>
      ) : (
        <button className="primary" disabled={state !== "ready"} onClick={capture}>
          <Icon name="camera" />이 화면 촬영
        </button>
      )}
      {/* 권한이 없어도 같은 작업을 계속할 수 있게 대안을 오류가 발생한 자리에 둡니다. */}
      {state === "error" && (
        <>
          <button className="secondary" onClick={() => gallery.current?.click()}>
            사진 선택
          </button>
          <button className="text-button" onClick={onManual}>
            장소 이름 직접 입력
          </button>
        </>
      )}
      <input
        ref={gallery}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="오류 화면 사진 파일"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            release();
            onPhoto(file);
          }
        }}
      />
      <button className="secondary" onClick={onCancel}>
        촬영 취소
      </button>
    </section>
  );
}
