/**
 * 사진으로 주변 장소 확인: 사진 → OCR → 검색어 확인 → 후보 → 사용자 확인.
 * 이 화면의 장소 선택은 GPS·출발지·목적지·길 안내 상태를 변경하지 않습니다.
 */
import {
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type Ref,
} from "react";
import {
  distanceBetween,
  formatDistance,
  type Place,
} from "../../shared/navigation";
import { Icon } from "../ui";
import { getUserPosition, searchPlaces, type UserPosition } from "./client";
import { PhotoCapture } from "./PhotoCapture";
import { PhotoCropSelector } from "./PhotoCropSelector";
import {
  cropPhoto,
  preparePhoto,
  recognizedLines,
  startPhotoOcr,
  type OcrProgress,
  type PreparedPhoto,
  type PhotoCrop,
} from "./photoOcr";
import "./photoPlace.css";
import type { PhotoStep } from "./useAppHistory";

// ── 01. 화면 연결 규칙과 위치 검사 ──────────────────────────
export interface PhotoPageControls {
  /** 부모의 화면 이동 전에 호출합니다. false이면 이동하지 않고 작업 폐기 확인창을 기다립니다. */
  beforeNavigate: (withinPhoto: boolean) => boolean;
}
interface Props {
  step: PhotoStep;
  onStepChange: (step: PhotoStep, replace?: boolean) => void;
  onBack: () => void;
  onExit: () => void;
  controls: Ref<PhotoPageControls>;
  initialPosition: UserPosition | null;
  configured: boolean;
  onDone: (place: Place) => void;
}
// 주변 장소 검색에는 2분 이내/추정 오차 100m 이내 위치만 사용합니다. 보행 안내의 정확도 기준과는 별개입니다.
const validOrigin = (point: UserPosition | null) =>
  point &&
  point.accuracy <= 100 &&
  point.timestamp <= Date.now() &&
  Date.now() - point.timestamp <= 120000
    ? point
    : null;
const message = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "처리하지 못했어요. 다시 시도해 주세요.";

// ── 02. 사진·선택 영역·검색 상태 ──────────────────────────
export function PhotoPlacePage({ initialPosition, configured, onDone, step, onStepChange: setStep, onBack, onExit, controls }: Props) {
  // 사진 원본(photo)과 임시 미리보기 주소(preview)는 화면 메모리에만 둡니다. 파일이나 서버에 저장하는 코드가 아닙니다.
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null),
    [preview, setPreview] = useState("");
  const [preparing, setPreparing] = useState(false),
    [readingProgress, setReadingProgress] = useState<OcrProgress>({
      phase: "preparing",
      progress: 0,
    });
  // crop은 사진의 어느 부분을 읽을지 나타내는 0~1 비율입니다. 실제 원본 자르기는 photoOcr.ts가 담당합니다.
  const [crop, setCrop] = useState<PhotoCrop | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [lines, setLines] = useState<string[]>([]),
    [chosenLines, setChosenLines] = useState<string[]>([]),
    [query, setQuery] = useState("");
  const [region, setRegion] = useState(""),
    [origin, setOrigin] = useState<UserPosition | null>(() =>
      validOrigin(initialPosition),
    );
  const [searchCenter, setSearchCenter] = useState<UserPosition | null>(null),
    [places, setPlaces] = useState<Place[]>([]),
    [selected, setSelected] = useState<Place | null>(null);
  const [searching, setSearching] = useState(false),
    [locating, setLocating] = useState(false),
    [error, setError] = useState("");
  const [exitOpen, setExitOpen] = useState(false);
  const leaveApproved = useRef(false), exitDialog = useRef<HTMLDialogElement>(null);
  const exitFocus = useRef<HTMLElement | null>(null);
  const captureFrom = useRef<"input" | "review">("input");
  const gallery = useRef<HTMLInputElement>(null),
    title = useRef<HTMLHeadingElement>(null);
  const version = useRef(0),
    request = useRef<AbortController | null>(null),
    ocr = useRef<ReturnType<typeof startPhotoOcr> | null>(null);
  const phase = useRef(step);
  phase.current = step;
  const hasWork = Boolean(photo || query.trim() || region.trim() || preparing || step === "reading");

  // ── 03. 작업 폐기 확인과 화면 이동 보호 ──────────────────────────
  // 상단 버튼과 브라우저 뒤로가기가 같은 보호 장치를 사용합니다. 사진은 저장소에 남기지 않습니다.
  useImperativeHandle(controls, () => ({
    beforeNavigate(withinPhoto) {
      if (leaveApproved.current) return true;
      if (exitOpen) { setExitOpen(false); return false; }
      if (withinPhoto) {
        // 사진 준비도 취소합니다. 뒤로간 뒤 늦게 준비된 이미지가 다시 영역 선택을 열면 안 됩니다.
        cancel();
        setPreparing(false);
        setSearching(false);
        setLocating(false);
        return true;
      }
      if (!hasWork) return true;
      exitFocus.current = document.activeElement as HTMLElement;
      setExitOpen(true);
      return false;
    },
  }));
  useLayoutEffect(() => {
    if (exitOpen) exitDialog.current?.showModal();
    else if (exitDialog.current?.open) {
      exitDialog.current.close();
      exitFocus.current?.focus();
    }
  }, [exitOpen]);

  // 나가기 확인 후에만 전체 사진 작업을 버립니다. 위치 비교용 장소 확인 완료는 별도입니다.
  function finishExit() {
    leaveApproved.current = true;
    setExitOpen(false);
    cancel();
    onExit();
  }

  // ── 04. 임시 사진 주소와 작업 정리 ──────────────────────────
  // 미리보기 URL은 사진 메모리를 붙잡으므로 사진 교체/화면 종료 시 반환합니다.
  useEffect(() => {
    if (!photo) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(photo.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  // 작업마다 번호를 바꿔 취소된 결과가 다음 사진이나 화면을 덮어쓰지 못하게 합니다.
  function cancel() {
    version.current++;
    request.current?.abort();
    request.current = null;
    ocr.current?.cancel();
    ocr.current = null;
  }
  useEffect(() => {
    const leave = () => {
      cancel();
      setPreparing(false);
      setSearching(false);
      setLocating(false);
      if (phase.current === "reading") {
        setStep("review", true);
        setError("화면을 떠나 글자 인식을 중지했어요.");
      }
    };
    const hidden = () => {
      if (document.hidden) leave();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  // 단계가 바뀌면 제목으로 초점을 옮겨 키보드/읽어주기 사용자도 새 내용을 찾게 합니다.
  useEffect(() => {
    title.current?.closest("main")?.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [step]);
  const previousStep = useRef(step);
  useLayoutEffect(() => {
    // 인식/검색 도중 뒤로갔을 때 늦은 결과가 다시 다음 단계로 보내지 못하게 합니다.
    if (previousStep.current !== step && (previousStep.current === "reading" || previousStep.current === "text")) {
      cancel();
      setSearching(false);
      setLocating(false);
    }
    previousStep.current = step;
  }, [step]);

  // ── 05. 사진 선택·교체·원본 검증 ──────────────────────────
  /** 사진 선택기의 숨김/복귀와 실제 인식 중단을 구분합니다. 선택된 파일은 복귀한 뒤 검증합니다. */
  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await acceptPhoto(file);
  }

  /** 앱 안에서 촬영한 사진과 선택한 파일이 같은 검증·영역 선택 흐름을 사용합니다. */
  async function acceptPhoto(file: File) {
    const fromCapture = phase.current === "capture";
    if (fromCapture) setStep(captureFrom.current, true);
    cancel();
    const token = version.current,
      controller = new AbortController();
    request.current = controller;
    setPreparing(true);
    setSearching(false);
    setLocating(false);
    setError("");
    try {
      const prepared = await preparePhoto(file, controller.signal);
      if (token !== version.current) return;
      // 새 사진 준비가 성공한 뒤에만 기존 선택/입력을 교체합니다. 취소/오류에는 이전 작업을 유지합니다.
      setPhoto(prepared);
      setUnreadable(false);
      setCrop(null);
      setSelected(null);
      setLines([]);
      setChosenLines([]);
      setQuery("");
      setPlaces([]);
      setStep("review", fromCapture || phase.current === "review");
    } catch (e) {
      if (token === version.current) setError(message(e));
    } finally {
      if (token === version.current) {
        setPreparing(false);
        request.current = null;
      }
    }
  }

  // ── 06. 선택한 영역에서 글자 읽기 ──────────────────────────
  /** OCR은 명시적으로 누를 때만 시작합니다. 사진 자체는 검색 서버에 보내지 않습니다. */
  async function readPhoto() {
    if (!photo || !crop) return;
    cancel();
    const token = version.current,
      controller = new AbortController();
    request.current = controller;
    setError("");
    setReadingProgress({ phase: "preparing", progress: 0 });
    setStep("reading");
    try {
      // 전체 사진을 먼저 축소하지 않고 선택한 원본 영역만 잘라 엔진에 전달합니다.
      const selectedPhoto = await cropPhoto(photo, crop, controller.signal);
      if (token !== version.current) return;
      const job = startPhotoOcr(selectedPhoto.blob, (value) => {
        if (token === version.current) setReadingProgress(value);
      });
      ocr.current = job;
      const result = await job.promise;
      if (token !== version.current) return;
      const choices = recognizedLines(result);
      setLines(choices);
      setChosenLines([]);
      setQuery("");
      setStep("text", true);
      setUnreadable(!choices.length);
    } catch (e) {
      if (token === version.current) {
        onBack();
        setError(message(e));
      }
    } finally {
      if (token === version.current) {
        ocr.current = null;
        request.current = null;
      }
    }
  }

  // ── 07. 검색어 편집·주변 위치·후보 검색 ──────────────────────────
  function editText() {
    setUnreadable(false);
    cancel();
    setSearching(false);
    setLocating(false);
    setPreparing(false);
    setStep("text");
    setError("");
  }
  function toggleLine(line: string) {
    const next = chosenLines.includes(line)
      ? chosenLines.filter((value) => value !== line)
      : [...chosenLines, line];
    setChosenLines(next);
    setQuery(next.join(" ").slice(0, 80));
  }

  /** 사진 검색용 위치만 확인하며 부모 화면의 GPS나 진행 중인 안내에 쓰지 않습니다. */
  async function locate() {
    cancel();
    const token = version.current,
      controller = new AbortController();
    request.current = controller;
    setLocating(true);
    setError("");
    try {
      const point = await getUserPosition(controller.signal);
      if (token === version.current) setOrigin(point);
    } catch (e) {
      if (token === version.current) {
        setOrigin(null);
        setError(message(e));
      }
    } finally {
      if (token === version.current) {
        setLocating(false);
        request.current = null;
      }
    }
  }

  /** 사용자가 확인한 단일 검색어만 요청합니다. OCR 점수로 장소를 자동 확정하지 않습니다. */
  async function search(event: FormEvent) {
    event.preventDefault();
    const name = query.trim(),
      center = validOrigin(origin),
      area = region.trim();
    if (name.length < 2) {
      setError("장소 이름을 2자 이상 입력해 주세요.");
      return;
    }
    if (!configured) {
      setError("지금은 장소를 검색할 수 없어요. 잠시 후 다시 시도해 주세요.");
      return;
    }
    if (!center && !area) {
      setError("현재 위치를 확인하거나 지역명을 입력해 주세요.");
      return;
    }
    const keyword = center ? name : `${area} ${name}`;
    if (keyword.length > 80) {
      setError("지역명과 검색어를 합해 80자 이내로 입력해 주세요.");
      return;
    }
    cancel();
    const token = version.current,
      controller = new AbortController();
    request.current = controller;
    setSearching(true);
    setError("");
    try {
      const result = await searchPlaces(
        keyword,
        controller.signal,
        center ?? undefined,
      );
      if (token !== version.current) return;
      setSearchCenter(center);
      setPlaces(result.places);
      setStep("results");
    } catch (e) {
      if (token === version.current) setError(message(e));
    } finally {
      if (token === version.current) {
        setSearching(false);
        request.current = null;
      }
    }
  }

  // ── 08. 촬영 화면과 공통 폐기 확인창 ──────────────────────────
  // 촬영도 사진 작업의 일부이므로 일반 화면과 같은 확인창을 사용합니다.
  // 촬영 화면을 먼저 반환하더라도 이 창이 없어지면, 뒤로가기는 막혔는데 확인할 수 없는 상태가 됩니다.
  const exitConfirmation = <dialog ref={exitDialog} className="photo-exit-dialog" aria-label="사진 확인을 그만할까요?" onCancel={event => { event.preventDefault(); setExitOpen(false); }}>
    <div className="dialog-inner">
      <h2>사진 확인을 그만할까요?</h2>
      <p>선택한 사진과 입력한 내용은 사라져요.</p>
      <button className="primary" autoFocus onClick={() => setExitOpen(false)}>계속 확인하기</button>
      <button className="secondary" onClick={finishExit}>그만하기</button>
    </div>
  </dialog>;
  if (step === "capture") return <><PhotoCapture onPhoto={file => void acceptPhoto(file)} onCancel={onBack} onManual={editText} />{exitConfirmation}</>;

  // ── 09. 진행 단계별 화면 표시 ──────────────────────────
  return (
    <section className="photo-place" aria-labelledby="photo-place-heading">
      <h2 id="photo-place-heading" ref={title} tabIndex={-1}>
        {step === "selected"
          ? "사진에서 찾은 장소"
          : step === "results"
            ? "어느 장소인가요?"
            : step === "text"
              ? unreadable ? "글자를 정확히 읽지 못했어요" : "읽은 글자를 확인해 주세요"
              : step === "reading"
                ? "사진의 글자를 읽고 있어요"
                : step === "review"
                  ? "읽을 글자 부분을 선택해 주세요"
                  : "지금 계신 곳을 보여 주세요"}
      </h2>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {/* 09-1. 사진 입력·영역 선택: 자동 실행하지 않고 사용자가 인식을 누를 때까지 미리보기만 보여줍니다. */}
      {(step === "input" || step === "review") && (
        <>
          {step==='input'&&<p className="photo-description">
            안전한 곳에 멈춰 주변 건물의 이름이나 글자가 보이게 촬영해 주세요.
          </p>}
          {step === "review" && preview && (
            <PhotoCropSelector
              src={preview}
              width={photo!.width}
              height={photo!.height}
              value={crop}
              onChange={setCrop}
            />
          )}
          {preparing && <p role="status">사진을 준비하고 있어요…</p>}
          <div className="photo-actions">
            <button
              className={step === "input" ? "primary" : "secondary"}
              disabled={preparing}
              onClick={() => { captureFrom.current = step === "review" ? "review" : "input"; setStep("capture"); }}
            >
              <Icon name="camera" />
              사진 촬영
            </button>
            <button
              className="secondary"
              disabled={preparing}
              onClick={() => gallery.current?.click()}
            >
              사진 선택
            </button>
          </div>
          {step === "review" && (
            <button
              className="primary"
              disabled={!crop}
              onClick={() => void readPhoto()}
            >
              선택한 영역 읽기
            </button>
          )}
          <button
            className="text-button"
            disabled={preparing}
            onClick={editText}
          >
            장소 이름 직접 입력
          </button>
          <p className="photo-description photo-privacy">
            사진은 이 기기에서 처리하고 저장하거나 서버에 보내지 않아요.
          </p>
        </>
      )}
      {/* 09-2. 사진 선택기는 필요할 때만 사용합니다. 사진 화면 진입만으로 권한을 요청하지 않습니다. */}
      <input
        ref={gallery}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="선택한 사진 파일"
        hidden
        onChange={(e) => void choosePhoto(e)}
      />
      {/* 09-3. 인식 진행: 준비와 글자 읽기 진행률은 별개입니다. 모델 다운로드 100%를 전체 완료로 표시하지 않습니다. */}
      {step === "reading" && (
        <div className="photo-reading" role="status">
          <Icon name="search" size={36} />
          <p>
            {readingProgress.phase === "preparing"
              ? "인식 기능을 준비하고 있어요…"
              : "사진의 글자를 읽고 있어요…"}
          </p>
          {readingProgress.phase === "recognizing" && (
            <progress
              value={readingProgress.progress}
              max={1}
              aria-label="글자 인식 진행률"
            />
          )}
          <small>
            처음에는 한국어·영어 자료를 내려받아 시간이 걸릴 수 있어요.
          </small>
          <button
            className="secondary"
            onClick={() => {
              cancel();
              onBack();
            }}
          >
            인식 취소
          </button>
        </div>
      )}
      {/* 09-4. 검색어 확인: 인식 원문을 검색하지 않고, 고른 줄/직접 고친 검색어에만 장소 검색을 연결합니다. */}
      {step === "text" && unreadable && (
        <div className="photo-recovery">
          <p className="photo-description" role="status">글자가 작거나 흐리면 정확히 읽기 어려워요. 글자 부분을 더 크게 선택하거나 다시 촬영해 주세요.</p>
          <button className="primary" onClick={() => { setCrop(null); onBack(); }}>글자 영역 다시 선택</button>
          <button className="secondary" onClick={() => { captureFrom.current = "review"; setStep("capture"); }}>다시 촬영</button>
          <button className="text-button" onClick={editText}>장소 이름 직접 입력</button>
        </div>
      )}
      {step === "text" && !unreadable && (
        <form className="photo-search" onSubmit={(e) => void search(e)}>
          {!!lines.length && (
            <>
              <p className="photo-description">
                불확실한 결과는 제외했어요. 실제 장소 이름과 일치하는 글자를 골라 주세요.
              </p>
              <div className="photo-lines" role="group" aria-label="읽은 글자">
                {lines.map((line) => (
                  <button
                    key={line}
                    type="button"
                    disabled={searching || locating}
                    aria-pressed={chosenLines.includes(line)}
                    onClick={() => toggleLine(line)}
                  >
                    {line}
                  </button>
                ))}
              </div>
            </>
          )}
          <label>
            장소 이름
            <input
              value={query}
              disabled={searching || locating}
              onChange={(e) => {
                setQuery(e.target.value);
                setChosenLines([]);
              }}
              maxLength={80}
              autoComplete="off"
              placeholder="예: 수협은행 서현역지점"
            />
          </label>
          <div className="photo-search-origin">
            <p>
              {validOrigin(origin)
                ? "현재 위치 주변 10km · 거리순으로 찾아요"
                : "주변을 찾을 위치 또는 지역명이 필요해요"}
            </p>
            <button
              type="button"
              className="text-button"
              disabled={searching || locating}
              onClick={() => void locate()}
            >
              {locating
                ? "현재 위치 확인 중…"
                : origin
                  ? "현재 위치 다시 확인"
                  : "현재 위치로 주변 검색"}
            </button>
          </div>
          {!validOrigin(origin) && (
            <label>
              지역명
              <input
                value={region}
                disabled={searching || locating}
                onChange={(e) => setRegion(e.target.value)}
                maxLength={40}
                placeholder="예: 성남시 분당구 서현동"
                autoComplete="off"
              />
            </label>
          )}
          <button
            className="primary"
            disabled={searching || locating || !configured}
            type="submit"
          >
            {searching ? "장소를 찾고 있어요…" : "장소 찾기"}
          </button>
          {!configured && (
            <p className="photo-description">
              장소 검색 연결을 확인한 뒤 다시 이용해 주세요.
            </p>
          )}
          {(searching || locating) && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                cancel();
                setSearching(false);
                setLocating(false);
              }}
            >
              조회 취소
            </button>
          )}
          {photo && (
            <button
              className="text-button"
              type="button"
              disabled={searching || locating}
              onClick={() => {
                setError("");
                setStep("review");
              }}
            >
              사진 다시 보기
            </button>
          )}
        </form>
      )}
      {/* 09-5. 후보 목록: 같은 체인의 지점이 여러 개여도 사용자가 주소를 비교해서 선택합니다. */}
      {step === "results" && (
        <>
          <p className="photo-description">
            {searchCenter
              ? "현재 위치 주변 10km · 거리순"
              : "입력한 지역명으로 검색했어요"}{" "}
            · 사진 속 장소와 주소를 비교해 주세요.
          </p>
          <div className="photo-candidates">
            {places.map((place) => (
              <button
                className="result-card"
                key={place.id}
                onClick={() => {
                  setSelected(place);
                  setStep("selected");
                }}
              >
                <Icon name="pin" />
                <span>
                  <strong>{place.name}</strong>
                  <small>{place.address}</small>
                  {searchCenter && (
                    <small>
                      직선{" "}
                      {formatDistance(distanceBetween(searchCenter, place))}
                    </small>
                  )}
                </span>
                <Icon name="chevron" size={18} />
              </button>
            ))}
          </div>
          {!places.length && (
            <p className="photo-empty">
              맞는 장소가 없어요. 상호·지점명이나 지역명을 바꿔 보세요.
            </p>
          )}
          <button className="secondary" onClick={onBack}>
            검색어 수정
          </button>
        </>
      )}
      {/* 09-6. 최종 장소 확인: 확인 완료는 화면만 닫습니다. 선택한 건물을 GPS나 길 안내 출발지로 대입하지 않습니다. */}
      {step === "selected" && selected && (
        <>
          <div className="photo-selected">
            <Icon name="pin" size={30} />
            <h3>{selected.name}</h3>
            <p>{selected.address}</p>
          </div>
          <p className="photo-description">
            사진에서 확인한 주변 장소예요. 현재 GPS 위치나 길 안내는 바뀌지
            않아요.
          </p>
          <button className="primary" onClick={() => { leaveApproved.current = true; onDone(selected); }}>
            확인 완료
          </button>
          <button className="secondary" onClick={onBack}>
            다른 후보 보기
          </button>
        </>
      )}
      {hasWork && <button className="text-button photo-exit" onClick={() => {
        exitFocus.current = document.activeElement as HTMLElement;
        setExitOpen(true);
      }}>사진 확인 그만하기</button>}
      {exitConfirmation}
    </section>
  );
}
