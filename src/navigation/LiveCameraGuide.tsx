/**
 * 실제 카메라 위 안내: GPS 경로의 다음 행동과 선택형 카메라 방향 맞추기를 표시합니다.
 */
import {CameraPreview} from '../CameraPreview';
import type {WalkingRoute,Place} from '../../shared/navigation';
import type {Progress,Fix} from '../../shared/tracking';
import {JourneyInstruction} from './RouteJourney';
import {CameraDirectionGuide} from './CameraDirectionGuide';

/** 영상이 재생될 때만 방향 UI를 마운트합니다. 닫기/오류 시 센서도 함께 해제됩니다. */
export function LiveCameraGuide({route,progress,position,positionReliable,active,notice,destination,overlayRoot,onOpenChange,closeSignal,launcherRoot}:{launcherRoot?:HTMLElement|null;route:WalkingRoute;progress:Progress;position:Fix|null;positionReliable:boolean;active:boolean;notice:string;destination:Place;closeSignal?:number;overlayRoot?:HTMLElement|null;onOpenChange?:(open:boolean)=>void}){
 return <div className="live-camera-guide"><CameraPreview launcherRoot={launcherRoot} closeSignal={closeSignal} live overlayRoot={overlayRoot} onOpenChange={onOpenChange} onMap={()=>{}} overlay={<div className="live-camera-overlay">
 <JourneyInstruction route={route} progress={progress} active={active} notice={notice} destination={destination} fix={position} surface="camera"/>
 <CameraDirectionGuide route={route} progress={progress} position={positionReliable?position:null} active={active}/>
 </div>}/></div>;
}
