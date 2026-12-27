import {test, expect, type Page} from '@playwright/test';
import {expandJourney} from './helpers/journey';

const route = {distanceMeters:144,durationSeconds:120,
  segments:[[{lat:37.5665,lng:126.978},{lat:37.567,lng:126.978},{lat:37.567,lng:126.979}]],
  steps:[{lat:37.5665,lng:126.978,description:'직진하세요',turnType:11},
    {lat:37.567,lng:126.978,description:'오른쪽으로 이동하세요',turnType:13},
    {lat:37.567,lng:126.979,description:'목적지 도착',turnType:201}]};

async function setup(page: Page) {
  await page.clock.install({time:new Date('2026-12-27T02:49:00Z')});
  await page.clock.pauseAt(new Date('2026-12-27T02:49:01Z'));
  await page.addInitScript(() => {
    // 데스크톱 Chrome의 가상 센서와 테스트가 주입한 표본을 섞지 않습니다.
    for (const name of ['deviceorientation','deviceorientationabsolute'])
      window.addEventListener(name,event=>{if(event.isTrusted)event.stopImmediatePropagation();},true);
    localStorage.setItem('gilbit.camera-route-intro.v1','1');
    const state = {ok:null as PositionCallback|null, requests:0, listeners:0, removed:0};
    Object.assign(window,{facingTest:state});
    const add = window.addEventListener.bind(window), remove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, fn: any, options: any) => {
      if(type === 'deviceorientationabsolute') state.listeners++;
      return add(type,fn,options);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, fn: any, options: any) => {
      if(type === 'deviceorientationabsolute') state.removed++;
      return remove(type,fn,options);
    }) as typeof window.removeEventListener;
    Object.defineProperty(window,'DeviceOrientationEvent',{configurable:true,value:class {
      static requestPermission(){state.requests++; return Promise.resolve('granted');}
    }});
    navigator.geolocation.getCurrentPosition = ok => ok({coords:{latitude:37.5665,longitude:126.978,accuracy:5},timestamp:Date.now()} as GeolocationPosition);
    navigator.geolocation.watchPosition = ok => {state.ok=ok;return 1;};
    navigator.geolocation.clearWatch = () => {};
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas=document.createElement('canvas');canvas.width=390;canvas.height=844;
      const context=canvas.getContext('2d')!;context.fillStyle='#536258';context.fillRect(0,0,390,844);
      const stream=canvas.captureStream(1);Object.assign(window,{facingStream:stream});return stream;
    };
  });
  await page.route('https://apis.openapi.sk.com/tmap/jsv2**',r=>r.abort());
  await page.route('**/api/navigation?**',r=>{
    const action = new URL(r.request().url()).searchParams.get('action');
    return r.fulfill({json:action==='config'?{searchConfigured:true}:action==='route'?{route}:
      action==='address'?{location:{address:'모의 출발지',area:'서울'}}:
      {places:[{id:'test',name:'모의 목적지',address:'모의 경로',category:'장소',lat:37.567,lng:126.979}]}});
  });
  await page.goto('/');
  await page.getByRole('textbox',{name:'실제 목적지 검색'}).fill('목적지');
  await page.getByRole('button',{name:'실제 장소 검색',exact:true}).click();
  await page.locator('.result-card').click();
  await page.getByRole('button',{name:'도보 경로 찾기',exact:true}).click();
  await page.getByRole('button',{name:'길 안내 시작',exact:true}).click();
  await gps(page);
  await expandJourney(page);
  await page.getByRole('button',{name:'실제 카메라 켜기',exact:true}).click();
  await expect(page.getByRole('button',{name:'방향 맞추기 켜기',exact:true})).toBeVisible();
}
async function gps(page: Page, lat=37.5665, lng=126.978, accuracy=5, age=0) {
  await page.evaluate(({lat,lng,accuracy,age})=>(window as any).facingTest.ok({
    coords:{latitude:lat,longitude:lng,accuracy},timestamp:Date.now()-age,
  }),{lat,lng,accuracy,age});
}
async function pose(page: Page, alpha=0, beta=90, absolute=true, accuracy: number|null=null, old=false) {
  await page.evaluate(({alpha,beta,absolute,accuracy,old})=>{
    const event=new Event(absolute?'deviceorientationabsolute':'deviceorientation');
    Object.assign(event,{alpha,beta,gamma:0,absolute});
    if(accuracy!==null) Object.assign(event,{webkitCompassAccuracy:accuracy});
    Object.defineProperty(event,'timeStamp',{value:performance.now()-(old?2000:0)});
    window.dispatchEvent(event);
  },{alpha,beta,absolute,accuracy,old});
}
const panel=(page:Page)=>page.getByRole('region',{name:'카메라 방향 맞추기'});
const arrow=(page:Page)=>page.getByTestId('camera-direction-arrow');
async function start(page:Page) {await page.getByRole('button',{name:'방향 맞추기 켜기',exact:true}).click();}

test('사용자 시작 후 정지 상태에서 직진·좌·우·반대 방향, 경로 회전과 별도 표시',async({page})=>{
  await setup(page);
  expect(await page.evaluate(()=>(window as any).facingTest.requests)).toBe(0);
  await start(page);await pose(page,0);
  await expect(panel(page)).toHaveAttribute('data-facing','forward');
  await expect(panel(page)).toContainText('방향 정확도 미확인');
  await expect(arrow(page)).toBeVisible();
  await pose(page,90);await expect(panel(page)).toHaveAttribute('data-facing','right');
  await pose(page,180);await expect(panel(page)).toHaveAttribute('data-facing','opposite');
  await pose(page,270);await expect(panel(page)).toHaveAttribute('data-facing','left');
  await expect(page.getByRole('region',{name:'카메라 경로 안내',exact:true})).toHaveAttribute('data-action','straight');
  await page.screenshot({path:'test-results/camera-facing-left-390.png'});
  await page.clock.runFor(15000);await gps(page,37.567,126.978);
  await pose(page,0);await expect(panel(page)).toHaveAttribute('data-facing','right');
  await pose(page,270);await expect(panel(page)).toHaveAttribute('data-facing','forward');
});

test('상대 이벤트는 절대값을 덮거나 연장하지 않고 만료·잘못된 자세·큰 오차·회전은 숨김',async({page})=>{
  await setup(page);await start(page);await pose(page);
  const before=await arrow(page).getAttribute('style');await pose(page,120,90,false);
  await expect(arrow(page)).toHaveAttribute('style',before!);
  await page.clock.runFor(1100);await expect(arrow(page)).toHaveCount(0);
  await pose(page);await expect(arrow(page)).toBeVisible();
  await pose(page,0,0);await expect(arrow(page)).toHaveCount(0);
  await pose(page);await expect(arrow(page)).toBeVisible();
  await pose(page,0,90,true,40);await expect(arrow(page)).toHaveCount(0);
  await pose(page);await pose(page,0,90,true,null,true);await expect(arrow(page)).toHaveCount(0);
  await pose(page);await page.evaluate(()=>window.dispatchEvent(new Event('orientationchange')));
  await expect(arrow(page)).toHaveCount(0);
  await page.evaluate(()=>Object.defineProperty(screen.orientation,'angle',{value:90,configurable:true}));
  await pose(page);await expect(arrow(page)).toHaveCount(0);
  await page.evaluate(()=>Object.defineProperty(screen.orientation,'angle',{value:0,configurable:true}));
  await pose(page);await expect(arrow(page)).toBeVisible();
});

test('오차 GPS·이탈·오래된 GPS·도착에서는 방향 화살표를 표시하지 않는다',async({page})=>{
  await setup(page);await start(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.clock.runFor(1000);await gps(page,37.5665,126.978,45);await pose(page);
  await expect(arrow(page)).toHaveCount(0);
  await page.clock.runFor(1000);await gps(page,37.5665,126.978);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.clock.runFor(1000);await gps(page,37.5665,126.978,120);await pose(page);
  await expect(arrow(page)).toHaveCount(0);
  await page.clock.runFor(1000);await gps(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.clock.runFor(1000);await gps(page,37.5665,126.978,5,20000);await pose(page);
  await expect(arrow(page)).toHaveCount(0);
  await page.clock.runFor(1000);await gps(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.clock.runFor(1000);await gps(page,37.568,126.978);await pose(page);
  await expect(arrow(page)).toHaveCount(0);
  await page.clock.runFor(1000);await gps(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.clock.runFor(11000);await pose(page);await expect(arrow(page)).toHaveCount(0);
  // 만료 확인 뒤 GPS를 다시 받아 추적을 유지한 채 도착 판정을 실제로 통과시킵니다.
  await gps(page);await page.clock.runFor(15000);await gps(page,37.567,126.978);
  await page.clock.runFor(15000);await gps(page,37.567,126.9788);
  await page.clock.runFor(5000);await gps(page,37.567,126.979);
  await page.clock.runFor(1000);await gps(page,37.567,126.979);await pose(page);
  await expect(page.getByRole('region',{name:'카메라 경로 안내',exact:true})).toContainText('목적지 근처에 도착했어요');
  await expect(arrow(page)).toHaveCount(0);
  await expect(page.getByRole('button',{name:'방향 맞추기 켜기',exact:true})).toBeDisabled();
});

test('권한 거절·미지원·이벤트 없음에도 기존 경로 카드를 유지한다',async({page})=>{
  await setup(page);
  await page.evaluate(()=>Object.assign(DeviceOrientationEvent,{requestPermission:()=>Promise.resolve('denied')}));
  await start(page);await expect(panel(page)).toContainText('권한이 꺼져');
  await page.evaluate(()=>Object.assign(DeviceOrientationEvent,{requestPermission:()=>Promise.resolve('granted')}));
  await start(page);await page.clock.runFor(5100);await expect(arrow(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('방향 수신이 멈춰');
  await page.getByRole('button',{name:'방향 맞추기 끄기'}).click();
  await page.evaluate(()=>Object.defineProperty(window,'DeviceOrientationEvent',{value:undefined,configurable:true}));
  await start(page);await expect(panel(page)).toContainText('지원하지 않아요');
  await expect(page.getByRole('region',{name:'카메라 경로 안내',exact:true})).toHaveAttribute('data-action','straight');
});

test('늦은 권한 허용 취소·지도 복귀·숨김 후 수신 해제 및 자동 재시작 없음',async({page})=>{
  await setup(page);
  await page.evaluate(()=>Object.assign(DeviceOrientationEvent,{requestPermission:()=>new Promise(resolve=>Object.assign(window,{allowFacing:resolve}))}));
  await start(page);await page.getByRole('button',{name:'방향 요청 취소'}).click();
  await page.evaluate(()=>(window as any).allowFacing('granted'));await pose(page);
  expect(await page.evaluate(()=>(window as any).facingTest.listeners)).toBe(0);
  await page.evaluate(()=>Object.assign(DeviceOrientationEvent,{requestPermission:()=>Promise.resolve('granted')}));
  await start(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.getByRole('button',{name:'지도 보기',exact:true}).click();await pose(page);
  expect(await page.evaluate(()=>{const s=(window as any).facingTest;return s.listeners-s.removed;})).toBe(0);
  expect(await page.evaluate(()=>(window as any).facingStream.getTracks().every((t:MediaStreamTrack)=>t.readyState==='ended'))).toBe(true);
  await expandJourney(page);await page.getByRole('button',{name:'실제 카메라 켜기',exact:true}).click();
  await expect(page.getByRole('button',{name:'방향 맞추기 켜기',exact:true})).toBeEnabled();
  await start(page);await pose(page);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));await pose(page);
  await expect(arrow(page)).toHaveCount(0);
  expect(await page.evaluate(()=>{const s=(window as any).facingTest;return s.listeners-s.removed;})).toBe(0);
});

test('카메라가 닫힌 뒤 늦은 센서 허용·영상 연결 끊김·탭 숨김은 센서를 해제한다',async({page})=>{
  await setup(page);
  await page.evaluate(()=>Object.assign(DeviceOrientationEvent,{requestPermission:()=>new Promise(resolve=>Object.assign(window,{allowFacing:resolve}))}));
  await start(page);await page.getByRole('button',{name:'지도 보기',exact:true}).click();
  await page.evaluate(()=>(window as any).allowFacing('granted'));await pose(page);
  expect(await page.evaluate(()=>(window as any).facingTest.listeners)).toBe(0);
  await expandJourney(page);await page.getByRole('button',{name:'실제 카메라 켜기',exact:true}).click();
  await page.evaluate(()=>Object.assign(DeviceOrientationEvent,{requestPermission:()=>Promise.resolve('granted')}));
  await start(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.evaluate(()=>(window as any).facingStream.getVideoTracks()[0].dispatchEvent(new Event('ended')));
  await expect(arrow(page)).toHaveCount(0);
  expect(await page.evaluate(()=>{const s=(window as any).facingTest;return s.listeners-s.removed;})).toBe(0);
  await page.getByRole('button',{name:'카메라 다시 켜기',exact:true}).click();
  await start(page);await pose(page);await expect(arrow(page)).toBeVisible();
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await expect(arrow(page)).toHaveCount(0);
  expect(await page.evaluate(()=>{const s=(window as any).facingTest;return s.listeners-s.removed;})).toBe(0);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await expect(arrow(page)).toHaveCount(0);
});

for(const width of [320,390,430])test(`${width}px 방향 화살표와 지도 복귀·큰 글씨 스크롤`,async({page})=>{
  await page.setViewportSize({width,height:740});await setup(page);await start(page);await pose(page,180);
  await expect(arrow(page)).toBeInViewport();
  await expect(page.getByRole('button',{name:'지도 보기',exact:true})).toBeInViewport();
  if(width===390)await page.screenshot({path:'test-results/camera-facing-opposite-390.png'});
  await page.addStyleTag({content:'html{font-size:200%!important}'});
  await page.setViewportSize({width,height:360});
  expect(await page.locator('.real-camera').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  const map=page.getByRole('button',{name:'지도 보기',exact:true});await map.scrollIntoViewIfNeeded();
  await expect(map).toBeInViewport();await map.click();
});
