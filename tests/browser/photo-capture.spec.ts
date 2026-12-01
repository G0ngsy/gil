/** 가상 카메라 영상/모의 GPS·API로 PWA 안 촬영→선택 영역의 경계를 검증합니다. 실기기 검증은 별도입니다. */
import {test,expect,type Page} from '@playwright/test';
test.use({launchOptions:{channel:'chrome',args:['--use-fake-device-for-media-stream']}});
async function open(page:Page){
 await page.addInitScript(()=>{
  sessionStorage.setItem('gilbit.intro.seen.v1','1');
  navigator.geolocation.getCurrentPosition=ok=>ok({coords:{latitude:37.5665,longitude:126.978,accuracy:8},timestamp:Date.now()} as GeolocationPosition);
  const native=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  Object.assign(window,{captureState:{calls:0,streams:[],constraints:null}});
  navigator.mediaDevices.getUserMedia=async c=>{const s=(window as any).captureState;s.calls++;s.constraints=c;const stream=await native(c);s.streams.push(stream);return stream;};
 });
 await page.route('https://apis.openapi.sk.com/tmap/**',r=>r.abort());
 await page.route('**/api/navigation?**',r=>r.fulfill({json:new URL(r.request().url()).searchParams.get('action')==='config'?{searchConfigured:true}:{location:{address:'공개 테스트 주소',area:'서울'}}}));
 await page.goto('/');
 await expect(page.getByRole('button',{name:'실제 장소 검색',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'현재 위치 확인',exact:true}).click();
 await page.getByRole('button',{name:'사진으로 주변 확인',exact:true}).click();
}
for(const width of [360,390,430])test(`${width}px 앱 안 촬영→미리보기, 홈 이탈 없이 카메라 해제`,async({page,context})=>{
 await context.grantPermissions(['camera']);await page.setViewportSize({width,height:844});await open(page);
 expect(await page.evaluate(()=>(window as any).captureState.calls)).toBe(0);
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();
 await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();
 await expect.poll(()=>page.locator('video').evaluate(v=>(v as HTMLVideoElement).videoWidth)).toBeGreaterThan(0);
 await page.getByRole('button',{name:'이 화면 촬영'}).click();
 await expect(page.getByRole('heading',{name:'읽을 글자 부분을 선택해 주세요'})).toBeVisible();
 await expect(page.getByRole('img',{name:'선택한 사진'})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).captureState.streams.every((s:MediaStream)=>s.getTracks().every(t=>t.readyState==='ended')))).toBe(true);
 expect(await page.evaluate(()=>(window as any).captureState.constraints.audio)).toBe(false);
 await expect(page.getByRole('button',{name:'선택한 영역 읽기'})).toBeDisabled();
 await page.getByRole('button',{name:'사진 전체 선택'}).click();
 await expect(page.getByRole('button',{name:'선택한 영역 읽기'})).toBeEnabled();
 expect(await page.locator('main').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
});
test('권한 거부 후 취소하면 사진 선택 화면으로 돌아간다',async({page})=>{
 await open(page);await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError');};});
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await expect(page.getByRole('alert')).toContainText('권한');
 await page.getByRole('button',{name:'촬영 취소'}).click();await expect(page.getByRole('button',{name:'사진 선택',exact:true})).toBeVisible();
});

test('권한 거절 화면에서 사진 선택·직접 입력으로 바로 이어지고 재시도할 수 있다',async({page})=>{
 await open(page);
 await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError');};});
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('설정');
 await page.screenshot({path:'test-results/camera-permission-recovery-390.png'});
 await expect(page.getByRole('button',{name:'사진 선택',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'카메라 다시 켜기'}).click();
 await expect(page.getByRole('alert')).toContainText('권한');
 await page.getByRole('button',{name:'장소 이름 직접 입력'}).click();
 await expect(page.getByLabel('장소 이름',{exact:true})).toBeVisible();
 await expect(page.locator('.home-hero')).toHaveCount(0);
});

test('작은 화면·큰 글씨에서 권한 오류 후 저장 사진으로 영역 선택을 계속한다',async({page})=>{
 await page.setViewportSize({width:320,height:440});await open(page);
 await page.addStyleTag({content:'html{font-size:200%!important}'});
 await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError');};});
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();
 const choose=page.getByRole('button',{name:'사진 선택',exact:true});await choose.scrollIntoViewIfNeeded();await expect(choose).toBeInViewport();
 const encoded=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=500;c.height=180;const x=c.getContext('2d')!;x.fillStyle='white';x.fillRect(0,0,500,180);x.fillStyle='black';x.font='50px sans-serif';x.fillText('도서관',20,90);return c.toDataURL().split(',')[1];});
 await page.getByLabel('오류 화면 사진 파일').setInputFiles({name:'library.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')});
 await expect(page.getByRole('heading',{name:'읽을 글자 부분을 선택해 주세요'})).toBeVisible();
 await expect(page.getByRole('img',{name:'선택한 사진'})).toBeVisible();
 expect(await page.locator('main').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
});
test('요청 중 취소 뒤 늦게 허용된 영상과 화면 숨김 카메라를 해제한다',async({page,context})=>{
 await context.grantPermissions(['camera']);await open(page);
 await page.evaluate(()=>{const native=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);(window as any).originalCapture=native;navigator.mediaDevices.getUserMedia=c=>new Promise(resolve=>{(window as any).resolveCapture=async()=>resolve(await native(c));});});
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await page.getByRole('button',{name:'촬영 취소'}).click();
 await page.evaluate(()=>(window as any).resolveCapture());
 await expect.poll(()=>page.evaluate(()=>(window as any).captureState.streams.every((s:MediaStream)=>s.getTracks().every(t=>t.readyState==='ended')))).toBe(true);
 await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async c=>{const stream=await (window as any).originalCapture(c);(window as any).hiddenStream=stream;return stream;};});
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();
 await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
 await expect(page.getByRole('alert')).toContainText('화면을 벗어나');
 expect(await page.evaluate(()=>(window as any).hiddenStream.getTracks().every((t:MediaStreamTrack)=>t.readyState==='ended'))).toBe(true);
});

test('촬영 중 상단/브라우저 뒤로가기는 기존 영역 선택과 사진을 보존하고 스트림을 끈다',async({page,context})=>{
 await context.grantPermissions(['camera']);await open(page);
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();await page.getByRole('button',{name:'이 화면 촬영'}).click();
 await page.getByRole('button',{name:'사진 전체 선택'}).click();const src=await page.getByRole('img',{name:'선택한 사진'}).getAttribute('src');
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();await page.getByRole('button',{name:'뒤로 가기',exact:true}).click();
 await expect(page.getByRole('img',{name:'선택한 사진'})).toHaveAttribute('src',src!);await expect(page.getByRole('button',{name:'선택한 영역 읽기'})).toBeEnabled();
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();await page.goBack();
 await expect(page.getByRole('img',{name:'선택한 사진'})).toHaveAttribute('src',src!);expect(await page.evaluate(()=>(window as any).captureState.streams.every((s:MediaStream)=>s.getTracks().every(t=>t.readyState==='ended')))).toBe(true);
});

// 사진이 있는 촬영 화면에서도 공통 폐기 확인창은 항상 사용할 수 있어야 합니다.
test('촬영 중 여러 단계 뒤로가기도 폐기 확인·계속 촬영·명시적 종료를 제공한다',async({page,context})=>{
 await context.grantPermissions(['camera']);await open(page);
 await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();await page.getByRole('button',{name:'이 화면 촬영'}).click();
 await expect(page.getByRole('img',{name:'선택한 사진'})).toBeVisible();await page.getByRole('button',{name:'사진 촬영',exact:true}).click();await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();
 await page.evaluate(()=>history.go(-3));
 const confirm=page.getByRole('dialog',{name:'사진 확인을 그만할까요?'});await expect(confirm).toBeVisible();
 await page.getByRole('button',{name:'계속 확인하기',exact:true}).click();await expect(page.getByRole('button',{name:'이 화면 촬영'})).toBeEnabled();
 await page.evaluate(()=>history.go(-3));await expect(confirm).toBeVisible();await page.getByRole('button',{name:'그만하기',exact:true}).click();
 await expect(page.getByRole('heading',{name:'지금 계신 곳이 맞나요?'})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).captureState.streams.every((s:MediaStream)=>s.getTracks().every(t=>t.readyState==='ended')))).toBe(true);
});
