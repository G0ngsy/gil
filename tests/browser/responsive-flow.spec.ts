/** 작은 화면/큰 글씨/키보드에 따른 높이 축소를 검증합니다. 실제 OS 키보드 검증과 구분합니다. */
import {test,expect,type Page,type Locator} from '@playwright/test';
import {mockLocationMap} from './helpers/locationMap';
import {expandJourney} from './helpers/journey';
async function open(page:Page){
 await mockLocationMap(page);
 await page.addInitScript(()=>{
  sessionStorage.setItem('gilbit.intro.seen.v1','1');
  navigator.geolocation.getCurrentPosition=ok=>ok({coords:{latitude:37.5665,longitude:126.978,accuracy:8},timestamp:Date.now()} as GeolocationPosition);
  navigator.geolocation.watchPosition=ok=>{(window as any).responsiveFix=ok;return 1;};navigator.geolocation.clearWatch=()=>{};
 });
 await page.route('**/api/navigation?**',r=>{
  const action=new URL(r.request().url()).searchParams.get('action');
  return r.fulfill({json:action==='config'?{searchConfigured:true}:action==='address'?{location:{address:'서울 중구 세종대로',area:'서울'}}:action==='search'?{places:[{id:'1',name:'이름이 아주 긴 도서관과 시민 문화 공간',address:'서울 중구 세종대로의 긴 도로명 주소',lat:37.5675,lng:126.978}]}:{route:{distanceMeters:200,durationSeconds:180,segments:[[{lat:37.5665,lng:126.978},{lat:37.5675,lng:126.978}]],steps:[{lat:37.5665,lng:126.978,description:'보행로를 따라 이동하세요',turnType:11}]}}});
 });
 await page.goto('/');await expect(page.getByRole('button',{name:'실제 장소 검색',exact:true})).toBeEnabled();
}
async function reachable(button:Locator){await button.scrollIntoViewIfNeeded();await expect(button).toBeInViewport();}
async function fits(page:Page){
 expect(await page.locator('main').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
}
for(const width of [320,360,430])for(const scale of [1,2])test(`${width}px ${scale*100}% 키보드 높이 축소·경로·안내·종료`,async({page})=>{
 await page.setViewportSize({width,height:740});await open(page);
 await page.addStyleTag({content:`html{font-size:${scale*100}%!important}`});
 const search=page.getByRole('textbox',{name:'실제 목적지 검색'});await search.focus();await search.fill('도서관');
 await page.setViewportSize({width,height:360}); // 키보드가 차지한 영역을 제외한 높이를 모의합니다.
 await reachable(search);await fits(page);await search.press('Enter');
 await expect(page.locator('.result-card')).toBeVisible();await reachable(page.locator('.result-card'));await fits(page);
 await page.locator('.result-card').click();await reachable(page.getByRole('button',{name:'도보 경로 찾기',exact:true}));
 await page.getByRole('button',{name:'도보 경로 찾기',exact:true}).click();
 await reachable(page.getByRole('button',{name:'길 안내 시작',exact:true}));await fits(page);
 const summary=page.locator('.route-detail-list summary');await reachable(summary);await summary.click();
 await reachable(page.getByRole('list',{name:'경로 단계 타임라인'}));
 if(width===320&&scale===2)await page.screenshot({path:'test-results/route-small-text200.png'});
 await reachable(page.getByRole('button',{name:'길 안내 시작',exact:true}));await page.getByRole('button',{name:'길 안내 시작',exact:true}).click();
 await page.evaluate(()=>(window as any).responsiveFix({coords:{latitude:37.5665,longitude:126.978,accuracy:8},timestamp:Date.now()}));
 await expandJourney(page);
 const finish=page.locator('.journey-remaining').getByRole('button',{name:'안내 종료',exact:true});await reachable(finish);await finish.click();
 const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await reachable(dialog.getByRole('button',{name:'안내 종료',exact:true}));
 await dialog.getByRole('button',{name:'안내 종료',exact:true}).click();
 await expect(page.getByRole('heading',{name:/길 안내를\s*마쳤어요/})).toBeVisible();
 await reachable(page.getByRole('button',{name:'안내 마치기',exact:true}));await page.getByRole('button',{name:'안내 마치기',exact:true}).click();
 await expect(page.locator('.home-hero')).toBeVisible();await fits(page);
});

test('320px 큰 글씨 기록·이용 안내·위치·사진 입력과 뒤로가기',async({page})=>{
 await page.setViewportSize({width:320,height:440});await open(page);await page.addStyleTag({content:'html{font-size:200%!important}'});
 await page.getByRole('button',{name:'기록 자세히 보기'}).click();await fits(page);
 await page.getByRole('button',{name:'뒤로 가기',exact:true}).click();
 await page.getByRole('button',{name:'개인정보·이용 안내',exact:true}).click();await fits(page);
 await page.getByRole('button',{name:'뒤로 가기',exact:true}).click();
 await page.getByRole('button',{name:'현재 위치 확인',exact:true}).click();
 await reachable(page.getByRole('button',{name:'사진으로 주변 확인',exact:true}));await fits(page);
 await page.getByRole('button',{name:'사진으로 주변 확인',exact:true}).click();
 await page.getByRole('button',{name:'장소 이름 직접 입력'}).click();
 await page.getByLabel('장소 이름',{exact:true}).fill('도서관');await page.setViewportSize({width:320,height:360});
 await reachable(page.getByLabel('장소 이름',{exact:true}));await reachable(page.getByRole('button',{name:'장소 찾기',exact:true}));await fits(page);
 await page.getByRole('button',{name:'사진 확인 그만하기'}).click();
 const dialog=page.getByRole('dialog',{name:'사진 확인을 그만할까요?'});
 await reachable(dialog.getByRole('button',{name:'계속 확인하기'}));await dialog.getByRole('button',{name:'계속 확인하기'}).click();
 await expect(page.getByLabel('장소 이름',{exact:true})).toHaveValue('도서관');
 await page.getByRole('button',{name:'사진 확인 그만하기'}).click();await reachable(dialog.getByRole('button',{name:'그만하기',exact:true}));
 await dialog.getByRole('button',{name:'그만하기',exact:true}).click();
 await expect(page.getByRole('heading',{name:'지금 계신 곳이 맞나요?'})).toBeVisible();
 await page.getByRole('button',{name:'뒤로 가기',exact:true}).click();await expect(page.locator('.home-hero')).toBeVisible();
});
