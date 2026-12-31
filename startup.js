// This fallback works even when another app module cannot load.
let startupLanguage=String(navigator.language||'').toLowerCase().startsWith('lv')?'lv':'en';
try{startupLanguage=localStorage.getItem('gym-progress-language-v2')||startupLanguage;}catch{}
document.documentElement.lang=startupLanguage==='lv'?'lv':'en';
let startupFallbackShown=false;
function showStartupRecovery(){
 const app=document.getElementById('app');if(startupFallbackShown||!app||app.childElementCount)return;
 startupFallbackShown=true;
 const card=document.createElement('main');card.className='view';const title=document.createElement('h1');title.textContent='Gym Progress';
 const lv=document.documentElement.lang==='lv',note=document.createElement('p');note.textContent=lv?'Lietotnes failus neizdevās ielādēt. Atjauninājuma atkopšana pārbauda jaunāko vietnes laidienu, un atkopšanas lapa saglabā lokālos treniņu datus.':'App files could not load. Update recovery checks the latest website release; backup recovery keeps local workout data.';
 const actions=document.createElement('div');actions.className='stack';
 const update=document.createElement('a');update.className='button';update.href='./update-rescue.html';update.textContent=lv?'Atvērt atjauninājuma atkopšanu':'Open update recovery';
 const recovery=document.createElement('a');recovery.className='button secondary';recovery.href='./recovery.html';recovery.textContent=lv?'Atvērt atkopšanas kopijas':'Open backup recovery';
 card.append(title,note,actions);actions.append(update,recovery);app.append(card);
}
window.addEventListener('error',()=>showStartupRecovery(),true);
window.addEventListener('unhandledrejection',()=>showStartupRecovery());
// A module that stalls without firing an error must not leave the Home Screen
// app on a blank page. The fallback stays dormant if the app shell has rendered.
setTimeout(showStartupRecovery,15000);
try{document.documentElement.dataset.theme=localStorage.getItem('gym-progress-ui-theme-v2')||'system';}catch{}

// Register and check early so updates are still discoverable if app.js fails to
// load. The worker's install/activation guards and app.js coordinate safe use;
// this code never clears caches or local training data.
if ('serviceWorker' in navigator) {
  let earlyRegistration=null,earlyCheck=null,lastEarlyCheck=0;
  const checkEarlyUpdate=async(force=false)=>{
    if(document.visibilityState==='hidden')return;
    if(earlyCheck)return earlyCheck;
    if(!force&&Date.now()-lastEarlyCheck<60000)return;
    lastEarlyCheck=Date.now();
    earlyCheck=(async()=>{
      try{
        earlyRegistration=earlyRegistration||await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
        await earlyRegistration.update();
      }catch(error){console.warn('Early PWA update check deferred:',error);}
      finally{earlyCheck=null;}
    })();
    return earlyCheck;
  };
  void checkEarlyUpdate(true);
  window.addEventListener('pageshow',event=>void checkEarlyUpdate(!!event.persisted));
  window.addEventListener('focus',()=>void checkEarlyUpdate());
  window.addEventListener('online',()=>void checkEarlyUpdate(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkEarlyUpdate();});
}
