# 작은 화면·큰 글씨·키보드 높이 사용성 점검

기준: 2026-12-01, 78d83e4 이후 변경. 3번 작업. AI 지원 점검/구현/검증.

## 문제
기존 검사는 개별 화면의 작은 너비/큰 글씨 중심이었고, 검색에 초점을 둔 상태에서 높이가 줄어든 뒤 경로→안내→종료까지 이어지는 검사가 부족했다. 앱 높이는100dvh지만 viewport에 소프트 키보드의 콘텐츠 크기 조정 정책이 없었다. 실제 OS 키보드 동작을 데스크톱 검증과 혼동하면 안 된다.

## 원인
Chrome Android의 기본 resizes-visual 동작에서는 키보드가 visual viewport만 줄이고 layout viewport는 유지할 수 있다. 화면 안에 보이는 높이와 앱의 배치 기준이 달라질 수 있다. 기존 작은 화면 검사에서 버튼 잘림을 재현한 것은 아니며, 키보드 정책을 명시하지 않은 점을 보완했다.

## 해결방법
- viewport meta에 interactive-widget=resizes-content를 추가했다. 지원 브라우저가 키보드 표시 시 콘텐츠 기준 높이도 조정하도록 요청한다. 확대 제한(maximum-scale/user-scalable=no)은 추가하지 않았다. 새 라이브러리/전역 resize 감시/브라우저별 가상 보정은 추가하지 않았다.
- 새 responsive-flow7개:320/360/430px×글씨100/200%, 높이740→360px 축소(키보드가 차지한 공간 모의), 홈 입력/검색 결과/경로 찾기/타임라인/안내 종료/완료/홈까지 클릭·스크롤 접근·가로 넘침을 확인한다.
- 추가 작은 화면 흐름은 기록/이용 안내/위치 확인/사진 직접 입력/사진 나가기 확인 취소·입력 보존·확인 후 위치 복귀·홈 뒤로가기를 확인한다. 긴 장소명·주소를 사용한다.
- 기존 접근성/안내 배치/실제 카메라 접근성/뒤로가기/위치 비교/기록/촬영/검색 전환/이용 안내 검사를 함께 실행한다. 버튼 전체가 동시에 보인다는 뜻이 아니라 필요한 영역을 스크롤해 접근할 수 있는지 확인한다.
- Graphify 그래프가 없는 소규모 HTML/레이아웃 점검이라 실제 소스/호출 체인만 대조했다. 비밀 파일·사진/개인정보의 그래프 감지·추출은 실행하지 않았다. Superpowers의 원인 확인/검증과 Ponytail 최소 변경 원칙을 적용했다.

## 결과
변경 전 추가 화면 검사7개 통과, 기존 레이아웃을 불필요하게 바꾸지 않았다. viewport 정책 보완 뒤 빌드·단위146개 통과, 관련61개 브라우저 모두 통과했다. viewport 설정 자체는 단순 HTML 변경이므로 그 문자열을 그대로 반복하는 단위 검사는 만들지 않고 기존/추가 화면 흐름을 검증했다. 모든 센서/API/지도 SDK는 모의이며 카메라는 가상 영상이다. 실제 OS 키보드는 띄우지 않았고 화면 높이 축소를 모의했다. Chrome Android/Samsung Internet/iOS Safari/PWA의 실제 키보드·화면 회전·접근성 읽어주기·실기기 성능은 미확인이다. 이 설정을 지원하지 않는 브라우저의 동작까지 해결했다고 주장하지 않는다.

## 근거
- [Chrome Android viewport 동작](https://developer.chrome.com/blog/viewport-resize-behavior)
- [CSS Viewport 표준 interactive-widget](https://www.w3.org/TR/css-viewport/)
- [작은 화면에서 타임라인으로 스크롤한 모의 화면](../portfolio/assets/2026-12-01-route-small-text200.png)


## 2026-12-01 화면 사용성 운영 확인
제품5642f2e Vercel 배포6ckkM73kKkiJfzo7v5nk8vDyQWns success. 공개 https://gilbit.vercel.app/ HTTP200 HTML의 interactive-widget=resizes-content 반영 확인, 공개 앱 코드에서 responsive-flow7개 모두 통과.320/360/430px·글씨100/200%·740→360px 높이 축소·검색/경로/안내/종료/기록/위치/사진/나가기 및 뒤로가기를 모의 API/GPS/지도 SDK로 확인했다. 실제 OS 키보드/PWA/삼성 인터넷/iOS Safari 검증은 아니다. 후속은 문서만 갱신한다. AI 지원.
