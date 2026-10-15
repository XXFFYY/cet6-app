// A shared gesture keeps native scrolling and swallows the click following a hold.
export function createLongPress(onHold: (event: PointerEvent, target: HTMLElement) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined, start: PointerEvent | null=null, suppressClick=false
  const clear=()=>{clearTimeout(timer);timer=undefined}
  const detach=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);document.removeEventListener('visibilitychange',cancel)}
  function move(event:PointerEvent){if(start && event.pointerId===start.pointerId && Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)>8){clear();suppressClick=true}}
  function end(event:PointerEvent){if(start && event.pointerId===start.pointerId){clear();start=null;detach()}}
  function cancel(){clear();start=null;suppressClick=true;detach()}
  function begin(event:PointerEvent){
    if(event.button!==0 || event.isPrimary===false)return
    if(start){cancel();return}
    clear();suppressClick=false;start=event
    const target=event.currentTarget as HTMLElement
    timer=setTimeout(()=>{
      if(!start || !target.isConnected)return
      suppressClick=true
      try{navigator.vibrate?.(15)}catch{}
      onHold(event,target)
    },700)
    window.addEventListener('pointermove',move,{passive:true});window.addEventListener('pointerup',end);window.addEventListener('pointercancel',cancel);window.addEventListener('blur',cancel);document.addEventListener('visibilitychange',cancel)
  }
  function consumeClick(){const value=suppressClick;suppressClick=false;return value}
  return {begin,cancel,consumeClick}
}
export function sentenceSwipe(deltaX:number,deltaY:number): 'prev'|'next'|null {
  return Math.abs(deltaX)>45 && Math.abs(deltaX)>Math.abs(deltaY)*1.5 ? deltaX<0?'next':'prev' : null
}
