/** 사진 검증·원본 영역 자르기·OCR 작업 수명 관리. GPS를 변경하지 않습니다. */

// ── 01. 사진·인식 결과·선택 영역 형식 ──────────────────────────
export interface PreparedPhoto {
  blob: Blob;
  width: number;
  height: number;
}
/** 엔진 신뢰도는 정답 확률이 아니라 후보를 줄이기 위한 참고값입니다. */
export interface OcrLine { text: string; confidence: number; }
export interface OcrProgress {
  phase: "preparing" | "recognizing";
  progress: number;
}
/** 사진 표시 크기와 무관한 0~1 비율입니다. 원본 화소로 변환한 뒤 자릅니다. */
export interface PhotoCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}
const aborted = () => new DOMException("작업 취소", "AbortError");

// ── 02. 선택 비율을 원본 좌표로 변환 ──────────────────────────
/** 원본의 글자가 전체 사진 축소 과정에서 사라지지 않도록 선택 좌표부터 계산합니다. */
export function sourceCrop(width: number, height: number, crop: PhotoCrop) {
  if (
    ![width, height, crop.x, crop.y, crop.width, crop.height].every(
      Number.isFinite,
    ) ||
    width < 1 ||
    height < 1 ||
    crop.x < 0 ||
    crop.y < 0 ||
    crop.width <= 0 ||
    crop.height <= 0 ||
    crop.x + crop.width > 1.000001 ||
    crop.y + crop.height > 1.000001
  )
    throw new Error("사진 안에서 읽을 영역을 선택해 주세요.");
  const x = Math.round(width * crop.x),
    y = Math.round(height * crop.y);
  const right = Math.min(width, Math.round(width * (crop.x + crop.width))),
    bottom = Math.min(height, Math.round(height * (crop.y + crop.height)));
  if (right <= x || bottom <= y)
    throw new Error("읽을 글자가 포함되도록 영역을 조금 넓혀 주세요.");
  return { x, y, width: right - x, height: bottom - y };
}

// ── 03. 선택 사진 검증과 원본 준비 ──────────────────────────
/** 선택기 파일도 다시 검사합니다. 원본은 메모리에만 보관하고 영역 선택 전에는 축소하지 않습니다. */
export async function preparePhoto(
  file: File,
  signal: AbortSignal,
): Promise<PreparedPhoto> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("JPG·PNG·WebP 사진을 선택해 주세요.");
  if (!file.size || file.size > 10 * 1024 * 1024)
    throw new Error("10MB 이하의 사진을 선택해 주세요.");
  if (signal.aborted) throw aborted();
  const url = URL.createObjectURL(file),
    image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener("abort", cancel);
        image.onload = null;
        image.onerror = null;
      };
      const cancel = () => {
        cleanup();
        image.src = "";
        reject(aborted());
      };
      signal.addEventListener("abort", cancel, { once: true });
      image.onload = () => {
        cleanup();
        resolve();
      };
      image.onerror = () => {
        cleanup();
        reject(new Error("사진을 열지 못했어요. 다른 사진을 선택해 주세요."));
      };
      image.src = url;
    });
    if (signal.aborted) throw aborted();
    if (!image.naturalWidth || !image.naturalHeight)
      throw new Error("사진 크기를 확인하지 못했어요.");
    return {
      blob: file,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    image.src = "";
    URL.revokeObjectURL(url);
  }
}

// ── 04. 원본의 선택 영역만 잘라내기 ──────────────────────────
/** 선택 영역을 원본에서 직접 잘라낸 후에만 줄입니다. 원본 사진을 OCR 작업자로 넘기지 않습니다. */
export async function cropPhoto(
  photo: PreparedPhoto,
  crop: PhotoCrop,
  signal: AbortSignal,
): Promise<PreparedPhoto> {
  if (signal.aborted) throw aborted();
  const url = URL.createObjectURL(photo.blob),
    image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener("abort", cancel);
        image.onload = null;
        image.onerror = null;
      };
      const cancel = () => {
        cleanup();
        image.src = "";
        reject(aborted());
      };
      signal.addEventListener("abort", cancel, { once: true });
      image.onload = () => {
        cleanup();
        resolve();
      };
      image.onerror = () => {
        cleanup();
        reject(new Error("사진을 다시 열지 못했어요. 다시 선택해 주세요."));
      };
      image.src = url;
    });
    if (signal.aborted) throw aborted();
    const area = sourceCrop(image.naturalWidth, image.naturalHeight, crop);
    // 글자를 테두리에 너무 딱 붙이지 않도록 10px 여백을 두되 전체 출력은 2048px 이하입니다.
    const ratio = Math.min(1, 2028 / Math.max(area.width, area.height));
    const contentWidth = Math.max(1, Math.round(area.width * ratio)),
      contentHeight = Math.max(1, Math.round(area.height * ratio));
    const width = contentWidth + 20,
      height = contentHeight + 20;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("이 브라우저에서 사진을 처리하지 못했어요.");
    // 투명 PNG도 흰 바탕에 글자가 남게 하고 브라우저가 해석한 촬영 방향을 사용합니다.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(
      image,
      area.x,
      area.y,
      area.width,
      area.height,
      10,
      10,
      contentWidth,
      contentHeight,
    );
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) =>
          value
            ? resolve(value)
            : reject(new Error("사진을 처리하지 못했어요.")),
        "image/jpeg",
        0.92,
      ),
    );
    canvas.width = canvas.height = 0;
    if (signal.aborted) throw aborted();
    return { blob, width, height };
  } finally {
    image.src = "";
    URL.revokeObjectURL(url);
  }
}

// ── 05. 글자 인식 작업자 실행과 취소 ──────────────────────────
/**
 * 취소 가능한 OCR 한 건. 엔진 초기화가 끝나지 않아도 바깥 작업자를 즉시 종료할 수 있습니다.
 * 90초 제한은 성능 보장이 아니라 멈춘 작업을 정리하기 위한 상한입니다.
 */
export function startPhotoOcr(
  image: Blob,
  onProgress: (value: OcrProgress) => void,
) {
  const worker = new Worker("/photo-ocr-worker.js");
  let finish: (error?: Error, lines?: OcrLine[]) => void = () => {};
  const promise = new Promise<OcrLine[]>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(
      () =>
        finish(
          new Error(
            "인식이 오래 걸리고 있어요. 다시 시도하거나 직접 입력해 주세요.",
          ),
        ),
      90000,
    );
    finish = (error, lines) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      error ? reject(error) : resolve(lines ?? []);
    };
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress(data as OcrProgress);
      else if (data.type === "result" && Array.isArray(data.lines))
        finish(undefined, data.lines.slice(0, 100).filter((line: OcrLine) =>
          line && typeof line.text === "string" && Number.isFinite(line.confidence) && line.confidence >= 0 && line.confidence <= 100));
      else
        finish(
          new Error(
            "글자를 읽지 못했어요. 연결을 확인한 뒤 다시 시도하거나 직접 입력해 주세요.",
          ),
        );
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(
        new Error(
          "인식 기능을 준비하지 못했어요. 다시 시도하거나 직접 입력해 주세요.",
        ),
      );
    };
    // 드물게 메시지 전달 자체가 실패해도 작업자/시간 제한을 남기지 않습니다.
    try {
      worker.postMessage({ image });
    } catch {
      finish(
        new Error("사진을 인식 작업에 전달하지 못했어요. 다시 선택해 주세요."),
      );
    }
  });
  return { promise, cancel: () => finish(aborted()) };
}

// ── 06. 읽은 줄의 품질 검사와 정리 ──────────────────────────
/** 낮은 신뢰도/기호 위주 줄을 제외합니다. 실제 상호인지 판정하는 기능은 아니므로 사용자 확인을 유지합니다. */
export function recognizedLines(lines: readonly OcrLine[]): string[] {
  return [...new Set(lines
    // shortcut: 60점은 잠정 보류 기준이며 현장 사진 표본이 모이면 조정합니다. 정답 확률 60%가 아닙니다.
    .filter(line => Number.isFinite(line.confidence) && line.confidence >= 60 && line.confidence <= 100)
    .map(line => line.text.normalize('NFKC').replace(/\s+/g,' ').trim().slice(0,80))
    .filter(text => {
      const compact = text.replace(/\s/g,'');
      const letters = text.match(/[가-힣A-Za-z]/g)?.length ?? 0;
      const readable = text.match(/[가-힣A-Za-z0-9]/g)?.length ?? 0;
      return letters >= 2 && readable / compact.length >= 0.7;
    }))].slice(0,20);
}
