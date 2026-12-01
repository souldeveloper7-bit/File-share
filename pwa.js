(()=>{'use strict';
const el=id=>document.getElementById(id),banner=el('installbanner'),manual=el('install'),help=el('installhelp'),now=el('installnow');
let promptEvent=null,installedHere=false,prompting=false,dismissed=false;
const display=window.matchMedia('(display-mode: standalone)'),fullscreen=window.matchMedia('(display-mode: fullscreen)');
const isInstalled=()=>installedHere||display.matches||fullscreen.matches||navigator.standalone===true;
const isIOS=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(/Mac/i.test(navigator.platform)&&navigator.maxTouchPoints>1);
const isAndroid=/Android/i.test(navigator.userAgent);
const inApp=/Telegram|FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)/i.test(navigator.userAgent);
try{dismissed=sessionStorage.getItem('flashdrop.install.dismissed')==='1'}catch{}
banner.setAttribute('aria-label','Add to Home Screen');
banner.querySelector('.install-info strong').textContent='Add to Home Screen';
banner.querySelector('.install-info small').textContent='Add this website to your home screen for quick access.';
banner.style.cssText='position:fixed;bottom:calc(16px + env(safe-area-inset-bottom,0px));left:50%;transform:translateX(-50%);width:min(480px,calc(100% - 32px));margin:0;z-index:10000;box-shadow:0 12px 36px #0008';
manual.textContent='Add to Home Screen';
function sync(){const active=!isInstalled();banner.hidden=!active||!promptEvent||dismissed||prompting;manual.hidden=!active;if(!active)help.hidden=true;now.textContent='Add to Home Screen'}
function hideOffer(){dismissed=true;try{sessionStorage.setItem('flashdrop.install.dismissed','1')}catch{}sync()}
function steps(){
const items=inApp?['Open this website in your device browser using the app menu.','On iPhone or iPad, use Safari → Share → Add to Home Screen. On Android, open Chrome → menu → Install app or Add to Home screen.']:isIOS?['Open this website in Safari if you are using another browser.','Tap the Share button (square with an upward arrow).','Choose Add to Home Screen. Enable Open as Web App if shown.','Tap Add.']:isAndroid?['Open this website in Chrome.','Tap the browser menu (three dots).','Choose Install app or Add to Home screen, then confirm.']:['Open the browser menu or look for an install icon beside the address bar.','Choose Install FlashDrop or Install this site as an app, if offered.','If installation is unavailable, bookmark this site for quick access.'];
el('installsteps').replaceChildren(...items.map(s=>{const li=document.createElement('li');li.textContent=s;return li}));help.hidden=false;help.scrollIntoView({block:'nearest',behavior:'auto'});el('installclose').focus();
}
async function install(){if(isInstalled()||prompting)return;if(!promptEvent){steps();return}const p=promptEvent;promptEvent=null;prompting=true;sync();try{await p.prompt();const choice=await p.userChoice;if(choice?.outcome==='accepted'){installedHere=true;hideOffer();help.hidden=true}else hideOffer()}catch{steps()}finally{prompting=false;sync()}}
window.addEventListener('beforeinstallprompt',e=>{if(isInstalled())return;e.preventDefault();promptEvent=e;sync()});
window.addEventListener('appinstalled',()=>{installedHere=true;promptEvent=null;sync()});
display.addEventListener?.('change',sync);fullscreen.addEventListener?.('change',sync);
window.addEventListener('pageshow',sync);
now.addEventListener('click',install);manual.addEventListener('click',install);
el('installlater').addEventListener('click',hideOffer);el('installclose').addEventListener('click',()=>{help.hidden=true;manual.focus()});
sync();
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
})();