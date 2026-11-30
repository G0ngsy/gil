/**
 * 뒤로가기 훅: 화면과 카메라/확인창의 방문 순서를 브라우저 기록과 연결하며 홈에서는 기본 뒤로가기를 막지 않습니다.
 */
import {changeScreen,stopScreenMotion,type ScreenMotion} from './screenMotion';
import {useLayoutEffect,useRef,useState} from 'react';
export type Stage='home'|'results'|'route'|'map'|'history'|'privacy'|'ended'|'diagnostic'|'photo'|'position';
// 사진의 내용은 메모리에만 두고, 방문 기록에는 어느 단계인지만 남깁니다.
export type PhotoStep='input'|'capture'|'review'|'reading'|'text'|'results'|'selected';
export interface View{stage:Stage;overlay?:'camera'|'confirm';photoStep?:PhotoStep}
interface Entry extends View{session:string;depth:number}
const key='gilbitNavigation';
/** Browser back and the app back button share one stack; home never traps Back. */
export function useAppHistory(onChange:(next:View,previous:View)=>void,beforeLeave?:(next:View,previous:View)=>boolean){
 const initial=useRef<Entry>({stage:'home',session:crypto.randomUUID(),depth:0});
 const current=useRef(initial.current),notify=useRef(onChange);notify.current=onChange;
 const leaveGuard=useRef(beforeLeave);leaveGuard.current=beforeLeave;
 const entries=useRef(new Map<number,Entry>([[0,initial.current]]));
 const restoring=useRef(false);
 const pendingBackTo=useRef<Stage|null>(null);
 const [view,setView]=useState<View>(initial.current);
 const reset=useRef(false),travelling=useRef(false),queued=useRef<View|null>(null);
 // 방문 상태를 반영합니다. 뒤로 이동/홈 복귀일 때는 화면 정리 콜백도 실행합니다.
 function apply(next:Entry,announce=true){
  const previous=current.current;current.current=next;
  let motion:ScreenMotion='none';
  if(previous.stage!==next.stage){
   if((previous.stage==='results'&&next.stage==='route')||(previous.stage==='route'&&next.stage==='results'))motion='card';
   // 기록·위치 확인·사진 화면은 같은 푸시 연출을 쓰고 방문 깊이로 뒤로가기 방향을 결정합니다.
   else if((previous.stage==='home'&&(next.stage==='history'||next.stage==='position'))||((previous.stage==='history'||previous.stage==='position')&&next.stage==='home')||(previous.stage==='position'&&next.stage==='photo')||(previous.stage==='photo'&&next.stage==='position'))motion=next.depth<previous.depth?'push-back':'push-forward';
  }
  changeScreen(()=>{setView(next);if(announce)notify.current(next,previous);},motion);
 }
 function replace(next:Entry){history.replaceState({...history.state,[key]:next},'');}
 useLayoutEffect(()=>{
  replace(initial.current);
  const pop=(event:PopStateEvent)=>{
   // 취소한 브라우저 뒤로가기를 원래 기록으로 복구할 때 화면을 다시 바꾸지 않습니다.
   if(restoring.current){restoring.current=false;travelling.current=false;const target=pendingBackTo.current;pendingBackTo.current=null;if(target)backTo(target);return;}
   travelling.current=false;
   const entry=event.state?.[key] as Entry|undefined;
   if(reset.current){reset.current=false;replace(current.current);const next=queued.current;queued.current=null;if(next)go(next);return;}
   // Reloaded/finished journeys are not revived by stale forward/back entries.
   if(entry&&entry.session!==current.current.session){history.back();return;}
   if(!entry)return;
   if(entry.overlay){history.back();return;} // Never revive camera or stale confirmation via Forward.
   // 종료한 사진 작업은 이미 메모리에서 해제되었습니다. 앞으로가기로 빈 후보 화면을 되살리지 않습니다.
   if(entry.stage==='photo'&&current.current.stage!=='photo'&&entry.depth>current.current.depth){history.back();return;}
   if(leaveGuard.current?.(entry,current.current)===false){
    const distance=current.current.depth-entry.depth;
    if(distance){restoring.current=true;travelling.current=true;history.go(distance);}
    return;
   }
   // 화면 숨김/재촬영의 일시 단계가 같은 화면으로 교체되면 중복된 이전 단계는 건너뜁니다.
   if(entry.stage==='photo'&&current.current.stage==='photo'&&entry.depth<current.current.depth&&(entry.photoStep??'input')===(current.current.photoStep??'input')){history.back();return;}
   // 앞으로가기로 촬영/인식을 다시 실행하지 않습니다. 사용자가 직접 시작해야 합니다.
   if(entry.stage==='photo'&&(entry.photoStep==='reading'||entry.photoStep==='capture')){
    entry.photoStep=entry.photoStep==='reading'?'review':'input';replace(entry);
   }
   apply(entry);
   const target=pendingBackTo.current;pendingBackTo.current=null;if(target)backTo(target);
  };
  window.addEventListener('popstate',pop);return()=>{stopScreenMotion();window.removeEventListener('popstate',pop);};
 },[]);
 // 다음 화면을 기록합니다. 홈 정리 중인 요청은 기록 이동이 끝난 뒤 반영합니다.
 function go(next:View){if(reset.current){queued.current=next;return;}if(next.stage===current.current.stage&&next.overlay===current.current.overlay&&next.photoStep===current.current.photoStep)return;const entry={...next,session:current.current.session,depth:current.current.depth+1};for(const depth of entries.current.keys())if(depth>=entry.depth)entries.current.delete(depth);entries.current.set(entry.depth,entry);history.pushState({...history.state,[key]:entry},'');apply(entry,false);}
 // 완료된 비동기 단계를 교체해 뒤로가기에서 인식을 다시 실행하지 않도록 합니다.
 function replaceView(next:View){const entry={...next,session:current.current.session,depth:current.current.depth};entries.current.set(entry.depth,entry);replace(entry);apply(entry,false);}
 // 사진 확인을 마치면 내부 단계를 건너뛰고 위치 비교로 한 번만 복귀합니다.
 function backTo(stage:Stage){if(travelling.current){pendingBackTo.current=stage;return;}const target=[...entries.current.values()].filter(entry=>entry.session===current.current.session&&entry.depth<current.current.depth&&entry.stage===stage).sort((a,b)=>b.depth-a.depth)[0];if(target){travelling.current=true;history.go(target.depth-current.current.depth);}else go({stage});}
 // 카메라 정리 등의 중복 알림으로 두 화면을 건너뛰지 않도록 이동 중 재호출을 막습니다.
 function back(){if(!reset.current&&!travelling.current){travelling.current=true;history.back();}}
 // X/종료는 홈까지 돌아가고 새 세션을 부여해 오래된 앞으로가기 기록을 무효화합니다.
 function home(){
  const depth=current.current.depth;
  const next:Entry={stage:'home',session:crypto.randomUUID(),depth:0};
  entries.current=new Map([[0,next]]);
  if(depth){reset.current=true;apply(next);history.go(-depth);}else{apply(next);replace(next);}
 }
 return {view,current,go,replace:replaceView,back,backTo,home};
}
