import {SupabaseAPI} from './api.js?v=0.4.3';
import {esc,dec2,dec4,fromDec2,formatMoney,formatQty,formatCount,localYear,icon,debounce} from './util.js?v=0.4.3';
import {parseCatalogueXlsx,inspectInvoiceXlsx,parseInvoiceRows,INVOICE_FIELDS} from './xlsx.js?v=0.4.3';
import {makeImportedXlsx,offerImportedDownload,makeInventoryXlsx,offerInventoryDownload} from './xlsx-export.js?v=0.4.3';
const APP_VERSION='0.4.3';
const ENTRY_SEARCH_PAGE_SIZE=50;
const root=document.getElementById('app');
const currentYear=localYear();
const years=[]; // Years are loaded from actual inventory rows by the database.
const cashOptions=['1.stāvs','2.stāvs','Tirgus'];
const cashLabel=v=>v==='1.stāvs'?'1. stāvs':v==='2.stāvs'?'2. stāvs':v;
let units=['gabali','komplekti','metri','kg'];
let unitLabels={'gabali':'gab.','komplekti':'kompl.','metri':'m','kg':'kg'};
const unitLabel=v=>unitLabels[v]||v||'';
let unitChoices=units.map(v=>({value:v,label:unitLabel(v)}));
const compactMoney=v=>v==null?'—':'€'+money(v).replace(/\s*€$/u,'');
const autocompleteOff='autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true"';
const ANOMALY_THRESHOLD_FIELDS=[
 {key:'markup_min_pz',rule:'ANO-04',group:'Cenu diagnostika',label:'Minim\u0101l\u0101 PZ cena uzcenojuma p\u0101rbaudei',unit:'EUR',min:0,max:100000,step:'0.01',decimals:2},
 {key:'markup_max_pct',rule:'ANO-04',group:'Cenu diagnostika',label:'Maksim\u0101lais uzcenojums',unit:'%',min:0,max:10000,step:'0.01',decimals:2},
 {key:'median_min_count',rule:'ANO-05',group:'Cenu diagnostika',label:'Minim\u0101lais sal\u012bdzin\u0101mu ievadu skaits',unit:'ieraksti',min:3,max:1000,step:'1',decimals:0},
 {key:'median_factor',rule:'ANO-05',group:'Cenu diagnostika',label:'B\u016btiska cenu l\u0113ciena koeficients',unit:'\u00d7',min:1.01,max:100,step:'0.01',decimals:2},
 {key:'quantity_max',rule:'ANO-06',group:'Daudzums un summas',label:'Daudzums vien\u0101 ievad\u0113 p\u0101rsniedz',unit:'vien.',min:0.01,max:100000000,step:'0.01',decimals:2},
 {key:'year_growth_pct',rule:'ANO-06Y',group:'Daudzums un summas',label:'Daudzuma pieaugums pret iepriek\u0161\u0113jo gadu',unit:'%',min:0,max:10000,step:'0.01',decimals:2},
 {key:'amount_mismatch_min',rule:'ANO-14',group:'Daudzums un summas',label:'Minim\u0101l\u0101 summas neatbilst\u012bba',unit:'EUR',min:0.01,max:10000,step:'0.01',decimals:2},
 {key:'line_total_max',rule:'ANO-15',group:'Daudzums un summas',label:'PZ vai PL rindas summa p\u0101rsniedz',unit:'EUR',min:0.01,max:100000000,step:'0.01',decimals:2},
 {key:'name_min_chars',rule:'ANO-18',group:'Teksts un atk\u0101rtojumi',label:'Minim\u0101lais nosaukuma garums',unit:'rakstz.',min:1,max:200,step:'1',decimals:0},
 {key:'repeat_pair_seconds',rule:'ANO-21',group:'Teksts un atk\u0101rtojumi',label:'Divu identisku ievadu interv\u0101ls',unit:'sek.',min:1,max:3600,step:'1',decimals:0},
 {key:'repeat_burst_count',rule:'ANO-23',group:'Teksts un atk\u0101rtojumi',label:'\u0100tru atk\u0101rtojumu skaits',unit:'ievades',min:3,max:10,step:'1',decimals:0},
 {key:'repeat_burst_seconds',rule:'ANO-23',group:'Teksts un atk\u0101rtojumi',label:'\u0100tru atk\u0101rtojumu interv\u0101ls',unit:'sek.',min:1,max:3600,step:'1',decimals:0},
];
const ANOMALY_RULES=[
 ['ANO-04','Cenu attiecība','Brīdina, ja plaukta cena ir zemāka par iegādes cenu vai uzcenojums pārsniedz slieksni.','PZ 2 €, PL 1 €'],
 ['ANO-05','Neparasta preces cena','Salīdzina vienas preces cenas; izceļ ievērojamu atšķirību no mediānas.','Parasti PZ 3 €, ievadīta PZ 15 €'],
 ['ANO-06','Pārāk liels daudzums','Vienā ierakstā ievadītais daudzums pārsniedz iestatīto robežu.','Ievadīti 250 gab.'],
 ['ANO-06Y','Daudzums salīdzinājumā ar iepriekšējo gadu','Salīdzina pašreizējā un iepriekšējā gada kopējo daudzumu vienādai precei.','Pērn 40 gab., šogad 80 gab.'],
 ['ANO-07','Nepozitīvs daudzums','Atrod vēsturiskus ierakstus ar nulles vai negatīvu daudzumu.','Daudzums 0'],
 ['ANO-10','Svītrkods pie vairākām precēm','Viens svītrkods norādīts precēm ar dažādiem kodiem vai nosaukumiem.','Viens EAN diviem dažādiem nosaukumiem'],
 ['ANO-11','Kods ar dažādiem nosaukumiem','Vienam preces kodam atrasti vairāki nosaukumi.','Kods 1001 ir arī citai precei'],
 ['ANO-13','Nesakrītošas mērvienības','Vienādai precei izmantotas dažādas mērvienības vai katalogam neatbilstoša mērvienība.','Vienreiz gabali, citreiz kilogrami'],
 ['ANO-14','Rindas summas neatbilstība','Saglabātā summa atšķiras no daudzuma un cenas reizinājuma.','3 gab. × 2 € nav 6 €'],
 ['ANO-15','Neparasti liela rindas summa','PZ vai PL kopsumma vienā ierakstā pārsniedz iestatīto robežu.','Kopējā summa 800 €'],
 ['ANO-18','Pārāk īss nosaukums','Preces nosaukums ir īsāks par iestatīto rakstzīmju skaitu.','Nosaukums “AB”'],
 ['ANO-19','Nosaukumā tikai cipari','Nosaukums nesatur burtus un ir veidots tikai no cipariem.','Nosaukums “12345”'],
 ['ANO-20','Neatļauta kase','Ierakstā norādīta kase, kas nav pieejamo kasu sarakstā.','Kase “Noliktava”'],
 ['ANO-21','Ātri atkārtota ievade','Tā pati prece ar vienādiem datiem drīz ievadīta atkārtoti.','Divi vienādi ieraksti 30 sekundēs'],
 ['ANO-23','Vairāki ātri atkārtojumi','Īsā intervālā vairākkārt ievadīta identiska prece.','Trīs vienādas ievades 15 sekundēs']
];
const nav=[['entry','Datu ievade','edit'],['scanner','Savienojums','phone'],['inventory','Preču saraksts','list'],['catalogue','Katalogs','box'],['stats','Statistika','chart'],['admin','Administrācija','settings']];
const safeNum=(v)=>String(v??'').trim().replace(',','.');
const money=(v)=>formatMoney(v);
const signedMoney=v=>{
 if(v===null||v===undefined||v==='')return '—';
 const formatted=money(v);
 try{const amount=dec4(String(v));return amount>0n?'+'+formatted:amount<0n?'−'+formatted.replace(/^[-−]/,''):formatted}
 catch{return Number(v)>0?'+'+formatted:formatted}
};
const inputMoney=v=>v===null||v===undefined||v===''?'':Number(String(v).replace(',','.')).toFixed(2);
const inputPz=v=>{if(v===null||v===undefined||v==='')return '';const n=String(v).replace(',','.');if(!/^\d+(\.\d{1,4})?$/.test(n))return n;const [whole,frac='']=n.split('.');return whole+'.'+frac.padEnd(2,'0').replace(/0+$/,'').padEnd(2,'0')};
const canonical=v=>String(v||'').trim().toLocaleLowerCase('lv').replace(/\s+/g,' ');
const dateLV=v=>v?new Intl.DateTimeFormat('lv-LV',{timeZone:'Europe/Riga',dateStyle:'medium',timeStyle:'short'}).format(new Date(v)):'Nav datuma';
const dateCompactLV=v=>v?new Intl.DateTimeFormat('lv-LV',{timeZone:'Europe/Riga',year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(v)):'—';
const actionLV={create:'Pievienots',replace:'Labots',void:'Anulēts',update:'Labots',hide:'Izņemts no kataloga'};
const cashFilter=[{value:'',label:'Visas'},...cashOptions.map(v=>({value:v,label:cashLabel(v)}))];
const eattr=esc;
const options=(arr,selected)=>arr.map(x=>{const item=x!==null&&typeof x==='object';const val=item?x.value:x;const label=item?x.label:x;return `<option value="${eattr(val)}" ${String(val)===String(selected)?'selected':''} ${item&&x.disabled&&String(val)!==String(selected)?'disabled':''}>${esc(label)}</option>`}).join('');
const fields=(id,label,value='',type='text',extra='')=>`<div class="form-field"><label for="${id}">${esc(label)}</label><input class="field" id="${id}" type="${type}" value="${eattr(value)}" ${autocompleteOff} ${extra}></div>`;
const fieldSelect=(id,label,values,selected)=>`<div class="form-field"><label for="${id}">${esc(label)}</label><select class="field" id="${id}">${options(values,selected)}</select></div>`;
class InventoryApp{
 constructor(){
  this.api=new SupabaseAPI(window.APP_CONFIG||{});this.me=null;
  this.section='entry';this.year=currentYear;this.config={active_year:currentYear,year_closed:false};this.search='';this.cash='';this.inventorySort='recent';this.inventoryDirection='desc';this.catalogueSort='alpha';this.catalogueDirection='asc';this.inventoryUser='';this.userCounts={};this.diagnostics=null;this.diagnosticError='';this.anomalyConfig=null;this.anomalyConfigError='';this.anomalyShowApproved=false;this.anomalySelections=new Set();this.anomalyPendingKeys=new Set();this.anomalyRulesConfig=null;this.anomalyRulesDesired=null;this.anomalyRulesOptimistic=null;this.anomalyRulesSaving=false;this.anomalyRulesError='';this.backupLast=null;this.backupBusy=false;this.importVatRate=21;this.importedXlsxBlob=null;this.statsCash='';this.offset=0;this.invPageSize=50;this.catPageSize=50;this.expandedRow=-1;this.expandedDetails=[];this.inlineHistory={};this.xlsxRows=[];this.xlsxInspection=null;this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxPreview=null;this.xlsxFileName='';this.importedSourceName='';this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;this.nextYearPreview=null;this.modalStack=[];this.daily=[];
  this.catalogue=[];this.inventory=[];this.entryResults=[];this.entryResultsHasMore=false;this.entryResultsLoadingMore=false;this.entryResultsMoreError=false;this.entrySearchParams=null;this.entryQuery='';this.entryDraft={code:'',name:'',barcode:'',quantity:'1.00',unit:'gabali',invoice_price:'',shelf_price:'',cash:'2.stāvs',note:''};this.entryRequestId=null;this.entrySeq=0;this.entryCatalogueOpen=false;this.entrySearchEnabled=true;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entryUnitManual=false;this.entryBarcodeFallbackCode='';this.entryBarcodeFallback=false;this.entryLinkedCatalogue=null;this.scanSource='entry';this.detail=null;this.stats=null;this.users=[];this.userStatusFilter='all';this.modal=null;this.suggest=[];this.busy=false;this.scanner=null;this.flash='';
  this.navHistoryReady=false;this.navigationSequence=0;this.lastSavedEntry=null;this.highlightEntryId=null;this.spotlightPending=false;
  this.entryRecentError=false;this.entryRecentLimit=10;
  this.entryRecentEnabled=window.innerWidth>=1180;this.entryDesktopMode=window.matchMedia('(min-width:1180px)').matches;
  this.entryInitialRows=[];this.entrySessionRows=new Map();this.entryFeedHead=null;this.entryFeedCursor=null;
  this.entryRecentPulse=new Set();this.entryFeedBusy=false;this.entryPollTimer=null;this.entryFeedYear=null;
  this.inventoryViewSnapshot=null;this.inventorySeenCursor=0;this.inventoryMarkerYear=null;this.inventoryUnreadCount=0;
  this.spotlightTimer=null;
  this.desktopPairId=null;this.desktopPairBusy=false;this.desktopPairWarningShown=false;this.mobilePairId=null;this.mobilePairBusy=false;this.mobileSendBusy=false;this.remoteScanner=null;this.remoteScannerTimer=null;this.mobileScanMessage='';this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;
  this.dailyChartObserver=null;this.dailyChartRows=[];this.dailyChartWidth=0;this.inventoryYears=null;this.financeSidebar=null;this.financeSidebarAt=0;this.financeSidebarBusy=false;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.isPhone=()=>window.matchMedia('(max-width:700px)').matches;
  window.addEventListener('popstate',e=>this.onBrowserBack(e));window.addEventListener('online',()=>this.renderNetworkStatus());window.addEventListener('offline',()=>this.renderNetworkStatus());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&this.section==='entry'&&this.showEntryRecent)this.pollEntryFeed().catch(()=>{});});
  this.pageCountKey='';this.pageCount=0;
  this.exportYear=null;this.exportBusy=false;
  this.entryPollTimer=setInterval(()=>{if(!document.hidden&&this.section==='entry'&&this.showEntryRecent)this.pollEntryFeed().catch(()=>{});},8000);
  window.addEventListener('resize',debounce(()=>{const desktop=window.matchMedia('(min-width:1180px)').matches;if(desktop!==this.entryDesktopMode){this.entryDesktopMode=desktop;if(this.section==='entry'){this.readQuickDraft();this.displaySection();if(this.showEntryRecent)this.loadEntryRecent().then(()=>this.pollEntryFeed()).catch(()=>{});}}},120));
  this.backupClock=setInterval(()=>this.updateBackupAge(),60000);
  this.pairPollTimer=setInterval(()=>{if(!document.hidden&&this.me){if(this.desktopPairId)this.pollDesktopPair().catch(()=>{});if(this.section==='scanner')this.pollMobilePair().catch(()=>{});}},1800);
  this.debouncedSearch=debounce(()=>this.section==='entry'?this.lookupEntry():this.loadSection(true),380);
  root.addEventListener('touchstart',e=>{if(this.section==='entry'&&e.target.closest('#entry-results')){const f=document.activeElement;if(f?.matches?.('#e-code,#e-name,#e-barcode'))f.blur();}},{passive:true});root.addEventListener('scroll',e=>{if(e.target?.id==='entry-results'&&e.target.scrollHeight-e.target.scrollTop-e.target.clientHeight<140&&this.entryResultsHasMore)this.loadMoreEntryResults().catch(()=>{});},true);
  root.addEventListener('click',e=>{if(e.target.classList?.contains('modal-backdrop')&&this.modal?.type==='quick-entry-success'){this.closeModal();return;}this.click(e)});root.addEventListener('focusin',e=>{if(this.section==='entry'&&this.entrySearchState==='empty'&&e.target.closest('.entry-form input, .entry-form select'))this.dismissEmptyCatalogue();});root.addEventListener('focusout',e=>this.blur(e));root.addEventListener('submit',e=>{if(e.target.id==='quick-entry-form'){e.preventDefault();this.saveQuickEntry().catch(err=>this.toast(err.message,'error'))}else if(e.target.id==='user-form'){e.preventDefault();this.saveUser().catch(err=>this.toast(err.message,'error'))}});root.addEventListener('change',e=>this.change(e));root.addEventListener('input',e=>this.input(e));root.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.modal)this.closeModal();if((e.key==='Enter'||e.key===' ')&&e.target.matches('tr.group-row[data-action=details]')){e.preventDefault();e.target.click()}});
 }
 get isAdmin(){return this.me?.role==='admin'}
 async loadAccountingSettings(){
  const options=await this.api.inventoryUnits();
  if(!Array.isArray(options)||!options.length)throw Error('Nav uzstādītas mērvienības (migrācija 018)');
  unitLabels=Object.fromEntries(options.map(r=>[r.unit,r.short_label||r.unit]));
  units=options.filter(r=>r.active).map(r=>r.unit);
  unitChoices=options.map(r=>({value:r.unit,label:unitLabel(r.unit),disabled:!r.active}));
  if(this.isAdmin)this.importVatRate=Number(await this.api.importVatRate());
 }

 get showEntryRecent(){return this.entryRecentEnabled&&window.matchMedia('(min-width:1180px)').matches}
 get current(){return !this.config.year_closed&&(this.section!=='inventory'||this.year===Number(this.config.active_year))}
 restoreViewYear(){const active=Number(this.config.active_year);let selected=active;try{if(this.isAdmin)selected=Number(localStorage.getItem('inventory_view_year_'+this.me.id))||active}catch{}this.year=Number.isInteger(selected)&&selected>=2000&&selected<=2100?selected:active}
 renderNetworkStatus(){const status=root.querySelector('#network-state');if(status)status.textContent=navigator.onLine?'Tiešsaistē':'Bezsaistē'}
 financeSidebarMarkup(){const s=this.financeSidebar;if(!s)return '<span class="sidebar-finance-wait">Summu kopsavilkums…</span>';return `<div class="side-finance-title"><span>${esc(this.config.active_year)}</span></div><div><span>PL summa</span><strong>${money(s.shelf_total)}</strong></div><div><span>PZ summa</span><strong>${money(s.invoice_total)}</strong></div><div class="side-finance-balance"><span class="sr-only">Starpība</span><span class="side-finance-amount mono">${signedMoney(s.difference)}</span></div>`}
 backupAgeText(){
  if(!this.backupLast)return 'Rezerves kopija vēl nav sagatavota';
  const elapsed=Math.max(0,Math.floor((Date.now()-new Date(this.backupLast).getTime())/60000));
  if(!Number.isFinite(elapsed))return 'Pēdējais kopijas laiks nav pieejams';
  if(elapsed===0)return 'Pēdējā kopija: tikko';
  if(elapsed<60)return `Pēdējā kopija: pirms ${elapsed} min.`;
  if(elapsed<1440)return `Pēdējā kopija: pirms ${Math.floor(elapsed/60)} st.`;
  return `Pēdējā kopija: pirms ${Math.floor(elapsed/1440)} d.`;
 }
 updateBackupAge(){const el=root.querySelector('#backup-last-age');if(el)el.textContent=this.backupAgeText()}
 async refreshBackupLast(){if(!this.isAdmin||!this.me)return;
  try{this.backupLast=await this.api.backupLast(Number(this.config.active_year));this.updateBackupAge()}
  catch(error){const el=root.querySelector('#backup-last-age');if(el)el.textContent='Pēdējās kopijas laiks nav pieejams';}
 }
 async downloadBackup(){
  if(!this.isAdmin||this.backupBusy)return;
  if(!navigator.onLine)throw Error('Rezerves kopijai nepieciešams savienojums ar serveri');
  this.backupBusy=true;const button=root.querySelector('[data-action="download-backup"]');if(button){button.disabled=true;button.textContent='Sagatavo kopiju…';}
  try{
   const year=Number(this.config.active_year),response=await this.api.inventoryBackup(year);
   if(!response||typeof response.sql!=='string'||!response.sql.startsWith('-- AssetAudit gada '))throw Error('Serveris neatgrieza derīgu SQL rezerves kopiju');
   const date=new Date(response.generated_at);
   if(!Number.isFinite(date.getTime()))throw Error('Nederīgs rezerves kopijas laiks');
   const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Riga',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
   const filename=`Inventarizacijas_rezerves_kopija_${parts.year}-${parts.month}-${parts.day}_${parts.hour}-${parts.second}.sql`;
   const blob=new Blob([response.sql],{type:'application/sql;charset=utf-8'}),url=URL.createObjectURL(blob);
   const link=document.createElement('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
   this.backupLast=response.generated_at;this.updateBackupAge();
   this.toast('Rezerves kopija sagatavota. Saglabājiet lejupielādēto SQL failu drošā vietā.');
  }finally{this.backupBusy=false;if(button?.isConnected){button.disabled=false;button.innerHTML=`${icon('download',14)} Rezerves kopija`;}}
 }
 async refreshSidebarFinance(force=false){if(!this.isAdmin||!this.me||this.financeSidebarBusy||(!force&&Date.now()-this.financeSidebarAt<60000))return;this.financeSidebarBusy=true;try{this.financeSidebar=await this.api.adminStats(Number(this.config.active_year),'');this.financeSidebarAt=Date.now();const host=root.querySelector('#sidebar-finance');if(host)host.innerHTML=this.financeSidebarMarkup()}catch{}finally{this.financeSidebarBusy=false}}
 async openInventoryContext(target){
  const year=Number(target?.year||this.config.active_year);
  this.year=year;this.inventoryUser='';this.cash='';this.search='';this.inventorySort='recent';this.inventoryDirection='desc';
  this.lastSavedEntry={...target,year};this.highlightEntryId=target?.entryId||'context';this.spotlightPending=true;
  await this.navigateSection('inventory',{searchOverride:''});
  let found=this.inventory.findIndex(g=>this.groupIsHighlighted(g));
  for(let page=1;found<0&&page<500;page++){
   const batch=await this.api.inventoryList({year,search:'',cash:'',sort:'recent',direction:'desc',user:'',limit:this.invPageSize,offset:page*this.invPageSize});
   if(!Array.isArray(batch)||!batch.length)break;
   found=batch.findIndex(g=>this.groupIsHighlighted(g));
   if(found>=0){this.offset=page*this.invPageSize;this.inventory=batch;this.expandedRow=-1;this.spotlightPending=false;this.displaySection();this.pulseInventorySpotlight();break;}
   if(batch.length<this.invPageSize)break;
  }
  if(found<0){this.highlightEntryId=null;this.lastSavedEntry=null;this.spotlightPending=false;this.toast('Ieraksts nav atrasts pilnajā sarakstā. Saraksts nav filtrēts.','warn')}
 }
 async boot(){
  if(this.api.configured&&this.api.session?.access_token){
   try{this.me=await this.api.me();this.config=await this.api.config();await this.loadAccountingSettings();this.restoreViewYear();this.initialiseNavigation();await this.loadSection();if(this.isAdmin)this.refreshBackupLast().catch(()=>{})}
   catch(e){
     if(e.status===401){this.api.session=null;this.api.store();this.me=null;this.login('Sesija ir beigusies. Pieslēdzieties vēlreiz.');}
     else this.startupProblem(e);
   }
  }else this.login();
 }
 login(message='',email=''){
  this.entryFeedHead=null;this.entryFeedCursor=null;this.entryFeedYear=null;this.entryInitialRows=[];this.entrySessionRows.clear();this.inventoryViewSnapshot=null;
  this.modal=null;this.stopScan();this.stopRemoteScanner();this.desktopPairId=null;this.mobilePairId=null;this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;this.mobileScanMessage='';this.modalStack=[];
  root.innerHTML=`<div class="login-screen"><section class="login-form-area"><div class="login-form"><h1>Inventarizācija</h1>${message?`<div role="alert" class="notice error">${esc(message)}</div>`:''}${!this.api.configured?`<div class="notice error">Supabase konfigurācija nav pieejama.</div>`:''}<form id="login-form" class="layout-stack" novalidate><div class="form-field"><label for="login-email">E-pasts</label><input class="field" id="login-email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(email)}" required></div><div class="form-field"><label for="login-pass">Parole</label><input class="field" id="login-pass" type="password" autocomplete="current-password" required></div><button class="btn primary block" type="submit" ${!this.api.configured?'disabled':''}>Pieslēgties</button></form></div></section></div>`;
  root.querySelector('#login-form')?.addEventListener('submit',e=>{e.preventDefault();this.loginNow()});
  root.querySelector('#login-email')?.focus();
 }
  async loginNow(){
    let email='';
    try{
      this.setBusy(true);
      email=root.querySelector('#login-email')?.value.trim();
      const pass=root.querySelector('#login-pass')?.value||'';
      if(!email)throw Error('Ievadiet e-pastu');
      if(!/^\S+@\S+\.\S+$/.test(email))throw Error('Ievadiet derīgu e-pasta adresi');
      if(!pass)throw Error('Ievadiet paroli');
      this.me=await this.api.login(email,pass);
    }catch(e){this.login(e.message,email);this.busy=false;return;}
    try{
      this.config=await this.api.config();
      await this.loadAccountingSettings();
      this.restoreViewYear();
      this.section='entry';
      this.initialiseNavigation();
      await this.loadSection();
      if(this.isAdmin)this.refreshBackupLast().catch(()=>{});
    }catch(e){this.startupProblem(e);}
    finally{this.busy=false;}
  }
  startupProblem(error){
    this.modal=null;this.stopScan();this.modalStack=[];
    const setup=error?.code==='MIGRATIONS_REQUIRED';
    const title=setup?'Nepieciešams datubāzes atjauninājums':'Neizdevās atvērt inventarizāciju';
    const detail=setup
      ?'Pieslēgšanās izdevās, taču inventarizācijas gada statusa funkcija nav pieejama. Pārbaudiet, vai Supabase datubāzē ir izpildītas migrācijas 005 un 006. Ja ir, atjaunojiet API shēmas kešatmiņu. Līdz tam datu ievade ir apturēta.'
      :'Pieslēgšanās sesija ir saglabāta. Pārbaudiet savienojumu vai datubāzes iestatījumus un mēģiniet vēlreiz.';
    root.innerHTML=`<div class="login-screen"><section class="login-form-area startup-problem" role="alert"><h1>${esc(title)}</h1><p>${esc(detail)}</p>${!setup?`<p class="startup-detail">${esc(error?.message||'Nezināma kļūda')}</p>`:''}<div class="startup-actions"><button type="button" class="btn primary" id="retry-startup">Pārbaudīt vēlreiz</button><button type="button" class="btn secondary" id="leave-startup">Izrakstīties</button></div></section></div>`;
    root.querySelector('#retry-startup')?.addEventListener('click',()=>this.boot());
    root.querySelector('#leave-startup')?.addEventListener('click',async()=>{await this.api.logout();this.me=null;this.login();});
  }
 initialiseNavigation(){
  // Keep a history entry for every app section, not a full page navigation.
  const target=new URL(location.href);target.hash='section='+encodeURIComponent(this.section);
  history.replaceState({assetAuditSection:this.section},'',target);
  try{
   const value=Number(localStorage.getItem('entry_recent_limit_'+this.me.id));
   if([5,10,20,50].includes(value))this.entryRecentLimit=value;
   const on=localStorage.getItem('entry_recent_enabled_'+this.me.id);
   if(on!==null)this.entryRecentEnabled=on==='1';
  }catch{}
  try{const cash=localStorage.getItem('entry_last_cash_'+this.me.id);if(cashOptions.includes(cash))this.entryDraft.cash=cash}catch{}
  this.navHistoryReady=true;
 }
 async navigateSection(id,{fromHistory=false,searchOverride=null}={}){
  if(!nav.some(([name])=>name===id)||id==='admin'&&!this.isAdmin||(id==='scanner'&&!window.matchMedia('(max-width:700px)').matches))return;
  if(this.section==='entry')this.readQuickDraft();
  if(this.section==='scanner'&&id!=='scanner'){this.stopRemoteScanner();this.mobilePairId=null;this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;this.mobileScanMessage='';}
  if(this.section==='entry'&&id!=='entry'&&this.desktopPairId){const old=this.desktopPairId;this.desktopPairId=null;this.api.remoteScannerCancel(old).catch(()=>{});} 
  if(id!=='inventory'&&this.section==='inventory'){
   this.lastSavedEntry=null;this.highlightEntryId=null;this.spotlightPending=false;
   this.inventoryViewSnapshot=null;this.inventoryMarkerYear=null;
  }
  this.section=id;this.search=searchOverride!==null?String(searchOverride):'';this.cash='';this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.inlineHistory={};
  if(!fromHistory&&this.navHistoryReady){const target=new URL(location.href);target.hash='section='+encodeURIComponent(id);history.pushState({assetAuditSection:id},'',target)}
  const seq=++this.navigationSequence;
  await this.loadSection();
  if(seq!==this.navigationSequence)return;
 }
 onBrowserBack(event){
  if(!this.me)return;
  const state=event.state;
  const fromHash=location.hash.startsWith('#section=')?decodeURIComponent(location.hash.slice(9)):null;
  const next=state?.assetAuditSection||fromHash;
  if(this.modal){this.modal=null;this.modalStack=[];this.stopScan();this.renderModal()}
  if(next&&next!==this.section)this.navigateSection(next,{fromHistory:true}).catch(e=>this.toast(e.message,'error'));
 }
 navButton(id,title,ico){return `<button class="nav-item ${this.section===id?'active':''}" data-action="nav" data-id="${id}" aria-current="${this.section===id?'page':'false'}"><span class="nav-icon">${icon(ico)}</span><span class="nav-label">${id==='admin'&&window.matchMedia('(max-width:700px)').matches?'Admin.':id==='inventory'?'<span class="nav-inventory-first">Preču</span> <span class="nav-inventory-last">saraksts</span>':title}</span></button>`}
shell(){
  const selected=nav.filter(n=>(this.isAdmin||n[0]!=='admin')&&(n[0]!=='scanner'||window.matchMedia('(max-width:700px)').matches));
  const title=nav.find(n=>n[0]===this.section)?.[1]||'Inventarizācija';
  root.innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand"><strong>Inventarizācija</strong></div><nav aria-label="Galvenā navigācija">${selected.map(n=>this.navButton(...n)).join('')}</nav><div class="sidebar-spacer"></div>${this.isAdmin?`<div class="sidebar-finance" id="sidebar-finance">${this.financeSidebarMarkup()}</div><div class="sidebar-backup"><button class="btn secondary sidebar-backup-button" type="button" data-action="download-backup" ${this.backupBusy?'disabled':''}>${icon('download',14)} ${this.backupBusy?'Sagatavo kopiju…':'Rezerves kopija'}</button><span id="backup-last-age" class="sidebar-backup-age">${this.backupAgeText()}</span></div>`:''}<div class="side-user"><div class="side-user-main"><strong>${esc(this.me?.display_name||'Lietotājs')}</strong><span>${this.isAdmin?'Administrators':'Lietotājs'}</span></div><button class="icon-btn side-logout" data-action="logout" title="Iziet" aria-label="Iziet">${icon('logout')}<span>Iziet</span></button></div></aside><main class="main"><header class="topbar"><h1>${esc(title)}</h1><div class="top-actions"><span class="small-status" id="network-state" aria-live="polite">${navigator.onLine?'Tiešsaistē':'Bezsaistē'}</span><button class="btn secondary" data-action="refresh" title="Pārlādēt datus" aria-label="Pārlādēt datus">${icon('refresh',18)}</button></div></header><div id="workspace"></div></main><div class="mobile-nav" style="--nav-count:${selected.length}" aria-label="Mobilā navigācija">${selected.map(n=>this.navButton(...n)).join('')}</div></div><div id="overlay-host"></div><div class="toast-holder" id="toast-host"></div>`;
 }
 banners(){
  if(this.section==='entry'&&this.config.year_closed)return `<div class="notice warn-strong" role="alert">${icon('alert')}<div><strong>Datu ievade nav atļauta.</strong>${this.config.active_year}. gada inventarizācija ir noslēgta.</div></div>`;
  if(this.section==='inventory'&&Number(this.year)!==Number(this.config.active_year))return `<div class="notice warn-strong year-view-alert" role="alert">${icon('alert')} Skata gads ${esc(this.year)} atšķiras no aktīvā inventarizācijas gada ${esc(this.config.active_year)}. Datu ievade attiecas tikai uz aktīvo gadu.</div>`;
  return '';
 }
 async countPages(){
  if(!['inventory','catalogue'].includes(this.section))return;
  const key=this.section==='inventory'?[this.me?.id,this.section,this.year,this.search,this.cash,this.inventoryUser].join('|'):[this.me?.id,this.section,this.search,this.config.active_year].join('|');
  if(this.pageCountKey===key)return;
  const count=this.section==='inventory'?await this.api.inventoryGroupCount(Number(this.year),this.search,this.cash,this.inventoryUser):await this.api.catalogueItemCount(this.search);
  this.pageCount=Math.max(0,Number(count)||0);this.pageCountKey=key;
 }
 pageFooter(size){
  const total=this.pageCount;
  const pages=Math.max(1,Math.ceil(total/size));const current=Math.min(pages,Math.floor(this.offset/size)+1);
  const selector=pages<=250?`<select class="field small page-select" id="page-select" aria-label="Atlasīt saraksta lapu">${options(Array.from({length:pages},(_,i)=>({value:i+1,label:`${i+1} / ${pages}`})),current)}</select>`:`<input class="field small page-number" id="page-select" type="number" min="1" max="${pages}" value="${current}" aria-label="Atlasīt saraksta lapu">`;
  return `<div class="field-row list-pages"><button class="btn secondary small" data-action="page-first" ${this.offset===0?'disabled':''} title="Pirmā lapa">Pirmā</button><button class="btn secondary small" data-action="page-prev" ${this.offset===0?'disabled':''}>Iepriekšējā</button>${selector}<button class="btn secondary small" data-action="page-next" ${current>=pages?'disabled':''}>Nākamā ${icon('chevron',15)}</button><button class="btn secondary small" data-action="page-last" ${current>=pages?'disabled':''} title="Pēdējā lapa">Pēdējā</button></div>`;
 }
 async loadSection(keepInput=false){
  const loadingStats=this.section==='stats';
  const loadToken=(this.statsLoadToken=(this.statsLoadToken||0)+1);
  if(loadingStats){document.querySelector('#stats-loading-backdrop')?.remove();const el=document.createElement('div');el.id='stats-loading-backdrop';el.className='stats-loading-backdrop';el.setAttribute('role','status');el.setAttribute('aria-live','polite');el.innerHTML='<div class="stats-loading-dialog"><span class="stats-loading-spinner" aria-hidden="true"></span><strong>Ielāde...</strong><span>Nolasām izvēlētā gada statistiku</span></div>';document.body.append(el)}
  try{
   if(this.section==='scanner'){
    this.shell();this.displaySection();await this.pollMobilePair();return;
   }
   if(this.section==='entry'){
    this.shell();this.displaySection();
    await this.loadEntryRecent();
    if(this.showEntryRecent)await this.pollEntryFeed();
    if(this.entrySearchEnabled&&this.entryCatalogueOpen&&this.entryHasSufficientQuery()&&this.current)await this.lookupEntry();
    return;
   }
   if(['inventory','stats','admin'].includes(this.section)&&this.inventoryYears===null){
    try{const choices=await this.api.inventoryYears();this.inventoryYears=(choices||[]).map(x=>Number(x.year)).filter(x=>Number.isInteger(x)&&x>=2000&&x<=2100).sort((a,b)=>b-a)}catch{this.inventoryYears=[]}
    if(!this.inventoryYears.includes(Number(this.year)))this.year=this.inventoryYears[0]||Number(this.config.active_year);
   }
   if(['inventory','catalogue'].includes(this.section)){await this.countPages();const pageSize=this.section==='inventory'?this.invPageSize:this.catPageSize;this.offset=Math.min(this.offset,Math.max(0,Math.ceil(this.pageCount/pageSize)-1)*pageSize);}
   if(this.section==='inventory'){
    if(this.isAdmin&&!this.users.length)this.users=(await this.api.adminUsers()).users||[];
    // Viewing historical inventory years is allowed; writing remains restricted by this.current.
    if(this.inventoryViewSnapshot===null||this.inventoryMarkerYear!==Number(this.year)){
     // Anomaly/read watermark feature paused at user's request. Do not write new view state.
     this.inventoryViewSnapshot=0;this.inventoryMarkerYear=Number(this.year);
    }
    this.inventory=await this.api.inventoryList({year:Number(this.year),search:this.search,cash:this.cash,sort:this.inventorySort,direction:this.inventoryDirection,user:this.inventoryUser,limit:this.invPageSize,offset:this.offset});
    this.inventoryUnreadCount=0; // Read/unread controls remain paused.
   }
   else if(this.section==='catalogue')this.catalogue=await this.api.catalogueSearchSorted(this.search,this.offset,this.catPageSize,this.catalogueSort,this.catalogueDirection);
   else if(this.section==='stats'){
    const y=Number(this.year);
    this.diagnosticError='';this.diagnostics=null;this.daily=[];
    // The expensive anomalies RPC is deliberately never called for legacy years.
    const [diagnostics,daily,stats]=await Promise.allSettled([
      y>=2026?this.api.inventoryAnomalies(y,this.statsCash,this.anomalyShowApproved):Promise.resolve(null),
      this.api.inventoryDaily(y,this.statsCash),
      this.isAdmin?this.api.adminStats(y,this.statsCash):y<2026?this.api.inventoryBasicCounts(y,this.statsCash):Promise.resolve(null)
    ]);
    // Never paint the response for a year or section that the user already changed.
    if(loadToken!==this.statsLoadToken||this.section!=='stats'||Number(this.year)!==y)return;
    if(diagnostics.status==='fulfilled')this.diagnostics=diagnostics.value;
    else this.diagnosticError=diagnostics.reason?.message||'Neizdevās nolasīt diagnostikas datus';
    if(daily.status==='fulfilled')this.daily=daily.value||[];
    if(this.isAdmin){if(stats.status==='rejected')throw stats.reason;this.stats=stats.value||{}}
    else{if(y<2026&&stats.status==='rejected')throw stats.reason;this.stats=y<2026?(stats.value||{entry_count:0,group_count:0}):{entry_count:this.diagnostics?.inventory?.entries??'—',group_count:this.diagnostics?.inventory?.positions??'—'};}
   }
   else if(this.section==='admin'&&this.isAdmin){
    this.users=(await this.api.adminUsers()).users||[];
    const counts=await this.api.adminUserCounts(this.year);
    this.userCounts=Object.fromEntries(counts.map(r=>[r.user_id,Number(r.entry_count)]));
    this.anomalyConfigError='';
    try{this.anomalyConfig=await this.api.adminAnomalyThresholds();}
    catch(error){this.anomalyConfig=null;this.anomalyConfigError=error?.message||'Neizdev\u0101s nolas\u012bt sliek\u0161\u0146us';}
    this.anomalyRulesError='';
    try{this.anomalyRulesConfig=await this.api.adminAnomalyRules();this.anomalyRulesDesired=null;this.anomalyRulesOptimistic=null;}catch(error){this.anomalyRulesConfig=null;this.anomalyRulesError=error?.message||'Neizdevās nolasīt pārbaudes noteikumus';}
   }
   if(this.section==='inventory'&&this.spotlightPending&&this.lastSavedEntry&&this.lastSavedEntry.year===Number(this.year)){
     const idx=this.inventory.findIndex(r=>this.groupIsHighlighted(r));
     if(idx!==-1){this.expandedRow=-1;this.expandedDetails=[];this.highlightEntryId=this.lastSavedEntry.entryId||'context';this.spotlightPending=false;}
   }
   this.shell();this.displaySection();
   if(this.section==='inventory'&&this.spotlightPending===false&&this.highlightEntryId)this.pulseInventorySpotlight();
   if(keepInput){const f=root.querySelector('#search-input');if(f){f.focus();f.setSelectionRange(f.value.length,f.value.length)}}
  }catch(e){this.shell();this.displaySection();this.toast(e.message,'error')}
  finally{if(loadingStats&&loadToken===this.statsLoadToken)document.querySelector('#stats-loading-backdrop')?.remove()}
 }
  displaySection(){const host=root.querySelector('#workspace');if(!host)return;
  if(this.dailyChartObserver){this.dailyChartObserver.disconnect();this.dailyChartObserver=null;}
  this.dailyChartWidth=0;
  host.innerHTML=this.banners()+(this.section==='entry'?this.entryView():this.section==='scanner'?this.scannerView():this.section==='inventory'?this.inventoryView():this.section==='catalogue'?this.catalogueView():this.section==='stats'?this.statsView():this.adminView());
  if(this.section==='stats')this.observeDailyChart();if(this.isAdmin)this.refreshSidebarFinance();
  if(window.matchMedia('(max-width:700px)').matches){const refresh=root.querySelector('.topbar [data-action="refresh"]');const row=host.querySelector('.toolbar')||host.querySelector('.admin-year-panel .panel-title')||host.querySelector('.remote-scanner-head');if(refresh&&row){refresh.classList.add('mobile-refresh-inline');const search=row.querySelector('.search-field');if(search)search.after(refresh);else row.append(refresh);}}
 }
 // Fixed initial snapshot and a separate, append-only session collection.
 // The record-count selector applies only to the starting snapshot, never to session arrivals.
 async ensureEntryFeed(){
  const year=Number(this.config.active_year);
  if(this.entryFeedHead!==null&&this.entryFeedYear===year)return;
  this.entryFeedYear=year;
  this.entryFeedHead=Number(await this.api.inventoryFeedHead(year));
  this.entryFeedCursor=this.entryFeedHead;
  this.entrySessionRows=new Map();
  await this.loadEntryRecent();
 }
 async loadEntryRecent(){
  if(!this.showEntryRecent)return;
  try{
   if(this.entryFeedHead===null||this.entryFeedYear!==Number(this.config.active_year)){
    const year=Number(this.config.active_year);
    this.entryFeedYear=year;
    this.entryFeedHead=Number(await this.api.inventoryFeedHead(year));
    this.entryFeedCursor=this.entryFeedHead;
    this.entrySessionRows=new Map();
   }
   this.entryInitialRows=[]; // Session-only panel: do not prepopulate with historical records.
   this.entryRecentError=false;
  }catch{
   this.entryRecentError=true;
  }
  this.renderEntryRecent();
 }
 async pollEntryFeed(){
  if(!this.showEntryRecent||this.entryFeedBusy||this.entryFeedHead===null)return;
  this.entryFeedBusy=true;
  const year=Number(this.config.active_year);
  const newIds=[];
  try{
   // Page through all committed additions in small bounded requests. No desktop refresh needed.
   for(let page=0;page<100;page++){
    const batch=await this.api.inventoryFeedPage(year,{after:this.entryFeedCursor,limit:200,ascending:true});
    if(!Array.isArray(batch)||!batch.length)break;
    for(const row of batch){
     const id=Number(row.feed_id);
     if(!Number.isSafeInteger(id)||id<=this.entryFeedCursor)continue;
     this.entryFeedCursor=id;
     this.entrySessionRows.set(id,row);
     if(row.action!=='void')newIds.push(id);
    }
    if(batch.length<200)break;
   }
   this.entryRecentError=false;
   if(newIds.length){newIds.forEach(x=>this.entryRecentPulse.add(x));this.renderEntryRecent();}
  }catch{this.entryRecentError=true;this.renderEntryRecent();}
  finally{this.entryFeedBusy=false;}
  if(newIds.length){
   setTimeout(()=>{
    for(const id of newIds)this.entryRecentPulse.delete(id);
    root.querySelectorAll('.entry-recent-table tr.is-pulsing').forEach(el=>el.classList.remove('is-pulsing'));
   },2000);
  }
 }
 get entryRecentRows(){
  const combined=new Map();
  for(const r of this.entryInitialRows||[])combined.set(Number(r.feed_id),r);
  for(const [id,r] of this.entrySessionRows)combined.set(id,r);
  return [...combined.values()].filter(r=>r.action!=='void').sort((a,b)=>Number(b.feed_id)-Number(a.feed_id));
 }
 renderEntryRecent(){const target=root.querySelector('#entry-recent-items');if(target)target.innerHTML=this.entryRecentBody();}
 entryRecentBody(){
  if(this.entryRecentError&&this.entryRecentRows.length===0)return '<div class="lookup-empty" role="status">Neizdevās ielādēt pēdējos ierakstus. Inventarizācijas ievade joprojām ir pieejama.</div>';
  if(!this.entryRecentRows.length)return '<div class="lookup-empty">Šajā sesijā vēl nav pievienotu ierakstu.</div>';
  let sessionToneIndex=0;
  return `<div class="table-wrap always-visible"><table class="data-table entry-recent-table"><thead><tr><th>Kods</th><th>Nosaukums</th><th>Svītrkods</th><th class="right">Daudzums</th><th>Mērv.</th><th class="right">PZ cena</th><th class="right">PL cena</th><th>Kase</th><th></th></tr></thead><tbody>${this.entryRecentRows.map((r,i)=>`<tr data-feed-id="${eattr(r.feed_id)}" class="${this.entryRecentPulse.has(Number(r.feed_id))?'is-pulsing':''} ${this.entrySessionRows.has(Number(r.feed_id))?'is-session-item session-tone-'+((sessionToneIndex++%2)?'b':'a'):''}"><td class="mono recent-code" title="${eattr(r.code||'')}">${esc(r.code||'—')}</td><td class="recent-name" title="${eattr(r.name)}">${esc(r.name)}</td><td class="mono recent-barcode" title="${eattr(r.barcode||'')}">${esc(r.barcode||'—')}</td><td class="right mono">${formatQty(r.quantity)}</td><td>${esc(unitLabel(r.unit))}</td><td class="right mono">${money(r.invoice_price)}</td><td class="right mono">${r.shelf_price==null?'—':money(r.shelf_price)}</td><td>${esc(cashLabel(r.cash))}</td><td><button type="button" class="btn small secondary" data-action="open-recent-entry" data-i="${i}" aria-label="Apskatīt ${eattr(r.name)} preču sarakstā">Apskatīt sarakstā</button></td></tr>`).join('')}</tbody></table></div>`;
 }
 entryRecentOptions(){return `<div class="entry-recent-options"><label class="entry-recent-toggle"><input type="checkbox" id="entry-recent-enabled" ${this.entryRecentEnabled?'checked':''}><span>Rādīt pēdējos ierakstus</span></label></div>`;}
 entryRecentView(){return `<section class="card entry-recent" ${!this.showEntryRecent?'hidden':''} aria-label="Pēdējās inventarizācijas pozīcijas"><div class="entry-recent-head"><h2>Pēdējie preču saraksta ieraksti</h2></div><div id="entry-recent-items">${this.entryRecentBody()}</div></section>`;}
scannerView(){
  const linked=!!this.mobilePairId;
  const succeeded=this.mobileScanSucceeded&&!linked;
  return `<section class="card remote-scanner-page"><div class="remote-scanner-head">${icon('phone',26)}<div><h2>Telefona skeneris</h2><p>${succeeded?'Nosūtīšana apstiprināta.':linked?'Savienojums ar datoru ir aktīvs.':'Savienojums ar datoru nav aktivizēts.'}</p></div></div>${succeeded?`<div class="remote-scan-success" role="status" aria-live="polite" aria-label="Svītrkods nosūtīts"><span class="remote-scan-success-circle" aria-hidden="true">${icon('check',62)}</span><strong>Svītrkods nosūtīts</strong><p>Savienojums ar datoru ir pārtraukts.</p></div>`:linked?`<div class="remote-scanner-video" id="remote-scanner-video"><video id="remote-video" autoplay muted playsinline></video><div class="barcode-target"></div><button type="button" class="camera-torch-btn" data-action="toggle-torch" data-scanner="remote" aria-pressed="false" aria-label="Ieslēgt kameras apgaismojumu" disabled>☀ Gaisma nav pieejama</button></div><div class="camera-tune-controls" data-camera-controls="remote"><label class="camera-tune-zoom" hidden>Tālummaiņa <input type="range" data-camera-zoom="remote" min="1" max="4" step="0.1" value="1"><output data-camera-zoom-value="remote">1×</output></label><label class="camera-tune-focus" hidden>Fokuss (tuvāk) <input type="range" data-camera-focus="remote" min="0" max="1" step="0.1" value="0"><output data-camera-focus-value="remote">Auto</output></label></div><p class="camera-scanner-help">Ja tuvumā attēls ir izplūdis, nedaudz attālini kameru un izmanto tālummaiņu vai fokusa slēdzi, ja tas ir pieejams.</p><div class="remote-scanner-controls"><button type="button" class="btn secondary" data-action="remote-start-camera">${icon('scan',16)} Ieslēgt kameru</button><div class="form-field"><label for="remote-manual-barcode">Svītrkods (manuāli)</label><div class="field-row"><input class="field" id="remote-manual-barcode" inputmode="text" ${autocompleteOff} maxlength="100" placeholder="Ievadiet svītrkodu"><button type="button" class="btn primary" data-action="remote-send-manual">Nosūtīt</button></div></div></div>`:`<div class="notice info remote-scanner-idle">Lai izmantotu skeneri, datorā pie svītrkoda lauka aktivizējiet savienojuma pogu.</div>`}${!succeeded?`<p class="remote-scan-status" id="remote-scan-status" role="status">${esc(this.mobileScanMessage)}</p>`:''}</section>`;
 }
 updateDesktopPairButton(){
  const button=root.querySelector('.remote-desktop-btn');if(!button)return;
  button.classList.toggle('is-active',!!this.desktopPairId);
  button.setAttribute('aria-pressed',this.desktopPairId?'true':'false');
  const title=this.desktopPairId?'Pārtraukt telefona savienojumu':'Savienot telefona skeneri';
  button.title=title;button.setAttribute('aria-label',title);
  button.disabled=this.desktopPairBusy;
 }
 async toggleDesktopPair(){
  if(this.desktopPairBusy)return;
  this.desktopPairBusy=true;this.updateDesktopPairButton();
  try{
   if(this.desktopPairId){const old=this.desktopPairId;this.desktopPairId=null;await this.api.remoteScannerCancel(old);this.toast('Telefona savienojums pārtraukts');}
   else{
    const id=crypto.randomUUID();await this.api.remoteScannerActivate(id);this.desktopPairWarningShown=false;
    if(this.section!=='entry'){await this.api.remoteScannerCancel(id);return;}
    this.desktopPairId=id;this.toast('Telefona skeneris aktivizēts uz 5 minūtēm');
   }
  }finally{this.desktopPairBusy=false;this.updateDesktopPairButton()}
 }
 async pollDesktopPair(){
  if(!this.desktopPairId||this.desktopPairBusy)return;
  const id=this.desktopPairId;
  this.desktopPairBusy=true;
  try{
   const r=await this.api.remoteScannerReceive(id);
   this.desktopPairWarningShown=false;
   if(this.desktopPairId!==id)return;
   if(r?.status==='closed'){this.desktopPairId=null;this.updateDesktopPairButton();this.toast('Telefona skenera savienojums beidzies');}
   else if(r?.status==='received'){
    this.desktopPairId=null;this.updateDesktopPairButton();
    const barcode=String(r.barcode||'').trim();
    if(barcode&&this.section==='entry'){
     this.readQuickDraft();this.fillQuickDraft({barcode});
     try{await this.handleBarcodeLookup(barcode)}catch(e){this.toast(e.message||'Kataloga meklēšana neizdevās','error')}
     this.toast('Svītrkods saņemts no telefona');
    }
   }
  }catch(e){if(this.desktopPairId===id&&!this.desktopPairWarningShown){this.desktopPairWarningShown=true;this.toast('Neizdevās pārbaudīt telefona savienojumu; mēģināšu atkārtoti.','warn')}}
  finally{this.desktopPairBusy=false;this.updateDesktopPairButton()}
 }
 async pollMobilePair(){
  if(this.section!=='scanner'||this.mobilePairBusy||this.mobileSendBusy||!this.me)return;
  this.mobilePairBusy=true;
  try{
   const rows=await this.api.remoteScannerMobileState();
   if(this.section!=='scanner'||this.mobileSendBusy)return;
   const next=rows?.[0]?.request_id||null;
   if(next&&next===this.lastCompletedMobilePairId)return;
   if(next!==this.mobilePairId){
    this.stopRemoteScanner();this.mobilePairId=next;
    if(next){this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;}
    if(next)this.mobileScanMessage='Noskenējiet svītrkodu. Pēc veiksmīgas nosūtīšanas savienojums tiks pārtraukts.';
    this.displaySection();
    if(next)this.startRemoteScanner().catch(()=>{});
   }
  }catch(e){if(this.section==='scanner')this.setMobileScanMessage('Savienojumu pašlaik nevar pārbaudīt. Mēģināšu atkārtoti.')}
  finally{this.mobilePairBusy=false}
 }
 stopRemoteScanner(){
  if(this.remoteScannerTimer)clearTimeout(this.remoteScannerTimer);
  this.remoteScannerTimer=null;
  const s=this.remoteScanner;this.remoteScanner=null;if(s)s.active=false;
  if(s?.stream)s.stream.getTracks().forEach(t=>t.stop());
 }
 async startRemoteScanner(){
  const id=this.mobilePairId;
  if(this.section!=='scanner'||!id||this.remoteScanner)return;
  const box=root.querySelector('#remote-scanner-video'),video=root.querySelector('#remote-video');
  if(!box||!video)return;
  if(!navigator.mediaDevices?.getUserMedia||!('BarcodeDetector' in window)){
   this.setMobileScanMessage('Automātiska kameras skenēšana šajā pārlūkā nav pieejama. Ievadiet svītrkodu manuāli.');return;
  }
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
   if(this.section!=='scanner'||this.mobilePairId!==id){stream.getTracks().forEach(t=>t.stop());return;}
   const scanner={id,stream,active:true};this.remoteScanner=scanner;
   video.srcObject=stream;await video.play();await this.bindTorchButton(scanner,'remote');
   const detector=new BarcodeDetector({formats:['ean_13','ean_8','code_128','code_39','upc_a','upc_e','itf']});
   const scan=async()=>{
    if(this.remoteScanner!==scanner||this.mobilePairId!==id||this.section!=='scanner')return;
    try{
     const found=await detector.detect(video);
     if(found[0]?.rawValue){await this.remoteSendCode(found[0].rawValue);return}
    }catch(e){if(e?.message&&!this.remoteScanner)return;}
    if(this.remoteScanner===scanner)this.remoteScannerTimer=setTimeout(scan,200);
   };scan();
  }catch{this.stopRemoteScanner();this.setMobileScanMessage('Kamera nav pieejama. Pārbaudi atļaujas vai ievadi svītrkodu manuāli.')}
 }
 setMobileScanMessage(value){this.mobileScanMessage=value;const el=root.querySelector('#remote-scan-status');if(el)el.textContent=value;}
 async remoteSendCode(value){
  const id=this.mobilePairId,code=String(value||'').trim();
  if(!id||this.mobileSendBusy||!code)return;
  this.stopRemoteScanner();
  this.mobileSendBusy=true;
  try{
   const ok=await this.api.remoteScannerSend(id,code);
   if(this.mobilePairId!==id)return;
   this.mobilePairId=null;
   this.mobileScanSucceeded=ok===true;
   this.lastCompletedMobilePairId=ok===true?id:null;
   this.mobileScanMessage=ok?'Svītrkods nosūtīts datoram. Savienojums aizvērts.':'Savienojums ir beidzies. Aktivizējiet to atkārtoti datorā.';
   this.displaySection();
  }catch(e){this.mobileScanSucceeded=false;this.mobileScanMessage=e.message;this.mobilePairId=null;this.displaySection()}
  finally{this.mobileSendBusy=false}
 }
 resetBarcodeFallback(){this.entryBarcodeFallbackCode='';this.entryBarcodeFallback=false;this.entryLinkedCatalogue=null;}
 barcodeFallbackMarkup(){
  const barcode=this.entryBarcodeFallbackCode;
  if(!barcode||String(this.entryDraft.barcode||'').trim()!==barcode)return '';
  const linked=this.entryLinkedCatalogue;
  if(linked)return `<div class="barcode-fallback-banner is-linked"><span>${icon('check',19)} <strong>Izvēlēta kataloga prece bez svītrkoda:</strong> ${esc(linked.code||'Bez koda')} · ${esc(linked.name)}. Saglabājot ievadi, svītrkods <span class="mono">${esc(barcode)}</span> tiks piesaistīts pēc datubāzes pārbaudes.</span></div>`;
  return `<div class="barcode-fallback-banner"><span><strong>Svītrkods ${esc(barcode)} nav atrasts.</strong> Meklē preci pēc koda vai nosaukuma — ieskenētais svītrkods vairs neierobežo meklēšanu, bet paliek ievades laukā. Izvēloties kataloga preci bez svītrkoda, to varēs droši piesaistīt saglabāšanas laikā.</span></div>`;
 }
 entryView(){
  const x=this.entryDraft,disabled=!this.current?'disabled':'';
  const searchInput=(id,label,value,placeholder,maxlength)=>`<div class="form-field search-entry-field"><label for="${id}">${esc(label)}</label><div class="clearable-input"><input class="field" id="${id}" value="${eattr(value)}" placeholder="${esc(placeholder)}" maxlength="${maxlength}" ${autocompleteOff} ${disabled}><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="${id}" title="Notīrīt ${esc(label.toLowerCase())}" aria-label="Notīrīt ${esc(label.toLowerCase())}" ${disabled}>${icon('close',14)}</button></div></div>`;
  return `<div class="entry-workspace">
    <section class="entry-search-sticky card" aria-label="Preces meklēšana un ievade">
      <div class="entry-heading"><h2>Preces identificēšana</h2></div>
      <div class="entry-search-fields">${searchInput('e-code','Preces kods',x.code,'Kods',50)}${searchInput('e-name','Nosaukums *',x.name,'Nosaukums',200)}<div class="form-field search-entry-field"><label for="e-barcode">Svītrkods</label><div class="clearable-input barcode-search"><span class="barcode-input-wrap"><input class="field" id="e-barcode" value="${eattr(x.barcode)}" maxlength="100" ${autocompleteOff} inputmode="numeric" placeholder="Svītrkods" ${disabled}><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-barcode" aria-label="Notīrīt svītrkodu" ${disabled}>${icon('close',14)}</button></span><button class="btn secondary remote-desktop-btn ${this.desktopPairId?'is-active':''}" type="button" data-action="toggle-remote-scanner" aria-pressed="${this.desktopPairId?'true':'false'}" title="${this.desktopPairId?'Pārtraukt telefona savienojumu':'Aktivizēt skenēšanu no telefona'}" aria-label="${this.desktopPairId?'Pārtraukt telefona savienojumu':'Savienot telefona skeneri'}" ${disabled}>${icon('phone',18)}</button><button class="btn secondary scan-sticky" type="button" data-action="scan-entry" ${disabled}>${icon('scan',17)} Skenēt</button></div></div></div>
      <div id="entry-barcode-fallback" class="entry-barcode-fallback" role="status" aria-live="polite" ${!this.barcodeFallbackMarkup()?'hidden':''}>${this.barcodeFallbackMarkup()}</div>
    </section>
    <section class="card entry-catalogue" id="entry-catalogue-panel" ${!this.entryCatalogueOpen||!this.entrySearchEnabled?'hidden':''} aria-label="Kataloga meklēšanas rezultāti"><header class="entry-catalogue-heading"><h2>Kataloga rezultāti</h2></header><div class="entry-results" id="entry-results" role="status" aria-live="polite">${this.renderEntryResults()}</div></section>
    <section class="card entry-form"><form id="quick-entry-form" autocomplete="off" novalidate><div class="entry-heading"><h2>Inventarizācijas ieraksts</h2></div><fieldset ${disabled} class="entry-fieldset"><div class="entry-fields">
      <div class="form-field entry-price"><label for="e-pz">Pavadzīmes cena *</label><div class="clearable-input monetary-input"><span class="currency-prefix" aria-hidden="true">€</span><input class="field" id="e-pz" ${autocompleteOff} inputmode="decimal" value="${eattr(inputPz(x.invoice_price))}"><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-pz" aria-label="Notīrīt pavadzīmes cenu">${icon('close',14)}</button></div></div>
      <div class="form-field entry-price"><label for="e-pl">Plaukta cena *</label><div class="clearable-input monetary-input"><span class="currency-prefix" aria-hidden="true">€</span><input class="field" id="e-pl" ${autocompleteOff} inputmode="decimal" value="${eattr(inputMoney(x.shelf_price))}"><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-pl" aria-label="Notīrīt plaukta cenu">${icon('close',14)}</button></div></div>
      <div class="entry-qty-cash-row"><div class="form-field entry-quantity"><div class="qty-labels"><label for="e-qty">Daudzums *</label><label for="e-unit">Mērvienība</label></div><div class="qty-row"><div class="qty-control"><button type="button" class="qty-btn qty-minus" data-action="qty-minus" aria-label="Samazināt daudzumu">−</button><input class="field qty-input" id="e-qty" ${autocompleteOff} inputmode="decimal" value="${eattr(x.quantity)}"><button type="button" class="qty-btn qty-plus" data-action="qty-plus" aria-label="Palielināt daudzumu">+</button></div><select class="field entry-unit-select" id="e-unit">${options(unitChoices,x.unit)}</select></div></div>
      <div class="form-field entry-floor"><span class="cash-label">Kase</span><div class="cash-options" role="group" aria-label="Kase">${cashOptions.map(v=>`<button type="button" class="cash-choice ${x.cash===v?'is-selected':''}" data-action="select-entry-cash" data-cash="${eattr(v)}" aria-pressed="${x.cash===v?'true':'false'}">${esc(cashLabel(v))}</button>`).join('')}</div></div></div>
      <div class="form-field entry-comment"><label for="e-note">Komentārs</label><div class="clearable-input"><input class="field" id="e-note" ${autocompleteOff} value="${eattr(x.note)}" maxlength="255"><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-note" aria-label="Notīrīt komentāru">${icon('close',14)}</button></div></div>
    </div><div class="entry-bottom"><div class="inline-msg" id="quick-entry-warning"></div><div class="entry-actions"><button class="btn secondary" type="button" data-action="clear-entry">Notīrīt</button><button class="btn primary" type="submit">Saglabāt</button></div></div></fieldset></form></section>
    ${this.entryRecentOptions()}
    ${this.entryRecentView()}
  </div>`;
 }
 entrySearchFilters(){
  const code=String(this.entryDraft.code||'').trim(),name=String(this.entryDraft.name||'').trim(),barcode=String(this.entryDraft.barcode||'').trim();
  if(this.entryBarcodeFallback){
   if(code.length<2&&name.length<3)return {code:'',name:'',barcode:''};
   return {code,name,barcode:''};
  }
  const sufficient=code.length>=2||name.length>=3||/^\d{7,}$/.test(barcode);
  if(!sufficient&&!this.entryForceSearch)return {code:'',name:'',barcode:''};
  return {code,name,barcode:/^\d+$/.test(barcode)?barcode:''};
 }
 entryHasSufficientQuery(){return Object.values(this.entrySearchFilters()).some(Boolean)}

 renderEntryResults(){
  if(this.entrySearchState==='loading')return '<div class="lookup-empty lookup-loading" role="status">Meklējam katalogā…</div>';
  if(this.entrySearchState==='error')return '<div class="lookup-empty">Meklēšana neizdevās. Pārbaudi savienojumu un mēģini vēlreiz.</div>';
  if(this.entrySearchState==='empty')return `<button type="button" class="lookup-empty dismiss-empty-results" data-action="dismiss-empty-catalogue">${this.entryBarcodeFallback?'Pēc koda un nosaukuma katalogā nekas nav atrasts.':'Katalogā nekas nav atrasts.'} <span>Pieskarties, lai aizvērtu</span></button>`;
  if(this.entrySearchState!=='results')return this.entryBarcodeFallback?'<div class="lookup-empty">Ievadi vismaz 2 koda vai 3 nosaukuma rakstzīmes, lai meklētu bez svītrkoda filtra.</div>':'<div class="lookup-empty">Meklēšana sākas no 2 koda rakstzīmēm, 3 nosaukuma rakstzīmēm vai 7 svītrkoda cipariem.</div>';
  const rows=(this.entryResults||[]).map((r,i)=>`<button type="button" class="lookup-row compact-lookup" data-action="pick-entry-catalogue" data-i="${i}" title="${eattr(r.name)}"><span class="lookup-code mono">${esc(r.code||'—')}</span><span class="lookup-row-name">${esc(r.name)}</span><span class="lookup-prices mono">${compactMoney(r.invoice_price)} <span class="price-separator">|</span> ${compactMoney(r.shelf_price)}</span><span class="lookup-year mono">${esc(r.source_year??'—')}</span></button>`).join('');
  return rows+(this.entryResultsHasMore||this.entryResultsLoadingMore?`<button type="button" class="entry-load-more" data-action="entry-load-more" ${this.entryResultsLoadingMore?'disabled':''}>${this.entryResultsLoadingMore?'Ielādējam nākamos…':this.entryResultsMoreError?'Ielāde neizdevās — mēģināt vēlreiz':'Rādīt nākamos rezultātus'}</button>`:'');
 }
 async lookupEntry(){
  const seq=++this.entrySeq;
  if(!this.entrySearchEnabled||!this.entryHasSufficientQuery()||this.section!=='entry'){this.entrySearchState='idle';this.entryCatalogueOpen=false;this.updateEntryResults();return}
  const params=this.entrySearchFilters();
  this.entryResults=[];this.entryResultsHasMore=false;this.entryResultsLoadingMore=false;this.entryResultsMoreError=false;this.entrySearchParams=params;
  this.entrySearchState='loading';this.entryCatalogueOpen=true;this.updateEntryResults();
  try{
   const results=await this.api.catalogueSearchFields(params,0,ENTRY_SEARCH_PAGE_SIZE);
   if(seq!==this.entrySeq||this.section!=='entry'||!this.entrySearchEnabled)return;
   if(['code','name','barcode'].some(k=>params[k]!==this.entrySearchFilters()[k]))return;
   this.entryResults=Array.isArray(results)?results:[];
   this.entryResultsHasMore=this.entryResults.length===ENTRY_SEARCH_PAGE_SIZE;
   this.entrySearchState=this.entryResults.length?'results':'empty';this.entryNoMatchAwaitNext=!this.entryResults.length;
   if(!this.entryBarcodeFallback&&!this.entryResults.length&&params.barcode){
    // Also support USB/Bluetooth scanners that type into the barcode input,
    // not only the camera/remote scanner which calls handleBarcodeLookup().
    const scanned=String(this.entryDraft.barcode||'').trim();
    if(scanned===params.barcode){
     this.entryBarcodeFallbackCode=scanned;this.entryBarcodeFallback=true;this.entrySearchSuppressed=false;
     if(params.code||params.name){await this.lookupEntry();return;}
     this.entrySearchState='idle';this.entryCatalogueOpen=true;
    }
   }
   this.updateEntryResults();
   const scroller=root.querySelector('#entry-results');if(scroller)scroller.scrollTop=0;
  }catch(e){if(seq===this.entrySeq){this.entrySearchState='error';this.entryNoMatchAwaitNext=false;this.updateEntryResults();this.toast(e.message||'Kataloga meklēšana neizdevās','error')}}
 }
 async loadMoreEntryResults(){
  if(this.section!=='entry'||!this.entryCatalogueOpen||!this.entrySearchEnabled||this.entrySearchState!=='results'||!this.entryResultsHasMore||this.entryResultsLoadingMore||!this.entrySearchParams)return;
  const seq=this.entrySeq,params={...this.entrySearchParams},offset=this.entryResults.length;
  this.entryResultsLoadingMore=true;this.entryResultsMoreError=false;this.updateEntryResults();
  try{
   const rows=await this.api.catalogueSearchFields(params,offset,ENTRY_SEARCH_PAGE_SIZE);
   if(seq!==this.entrySeq||this.section!=='entry'||!this.entryCatalogueOpen||!this.entrySearchEnabled)return;
   const page=Array.isArray(rows)?rows:[];
   this.entryResults.push(...page);
   this.entryResultsHasMore=page.length===ENTRY_SEARCH_PAGE_SIZE;
  }catch(e){if(seq===this.entrySeq){this.entryResultsMoreError=true;this.toast('Neizdevās ielādēt nākamos kataloga rezultātus','error')}}
  finally{if(seq===this.entrySeq){this.entryResultsLoadingMore=false;this.updateEntryResults();}}
 }
 dismissEmptyCatalogue(){if(this.entrySearchState!=='empty')return;this.entryNoMatchAwaitNext=false;this.entryCatalogueOpen=false;this.entrySearchState='idle';this.updateEntryResults();}
 updateEntryResults(){const panel=root.querySelector('#entry-catalogue-panel');if(panel)panel.hidden=!this.entryCatalogueOpen||!this.entrySearchEnabled;const target=root.querySelector('#entry-results');if(target){const top=target.scrollTop;target.innerHTML=this.renderEntryResults();target.scrollTop=top}const notice=root.querySelector('#entry-barcode-fallback');if(notice){const html=this.barcodeFallbackMarkup();notice.hidden=!html;notice.innerHTML=html}}
 handleEntrySearchChange({clearing=false}={}){
  const wasEmpty=this.entrySearchState==='empty';
  this.entrySeq++;this.entryResultsHasMore=false;this.entryResultsLoadingMore=false;this.entryResultsMoreError=false;this.entrySearchParams=null;
  this.entryQuery=[this.entryDraft.code,this.entryDraft.name,this.entryDraft.barcode].map(v=>v.trim()).filter(Boolean).join(' ');
  if(clearing){this.entryForceSearch=true;this.entrySearchSuppressed=false;}
  else if(!this.entryBarcodeFallback&&(wasEmpty||this.entrySearchSuppressed)){this.entrySearchSuppressed=true;this.entryCatalogueOpen=false;this.entrySearchState='idle';this.updateEntryResults();return;}
  this.entryNoMatchAwaitNext=false;
  if(!this.entryHasSufficientQuery()){this.entryForceSearch=false;this.entryCatalogueOpen=this.entryBarcodeFallback;this.entrySearchState='idle';this.updateEntryResults();return;}
  this.entrySearchState='loading';this.entryCatalogueOpen=true;this.updateEntryResults();this.debouncedSearch();
 }

 readQuickDraft(){
  const map={code:'e-code',barcode:'e-barcode',name:'e-name',invoice_price:'e-pz',shelf_price:'e-pl',cash:'e-cash',unit:'e-unit',quantity:'e-qty',note:'e-note'};
  for(const [k,id] of Object.entries(map)){const f=root.querySelector('#'+id);if(f)this.entryDraft[k]=f.value}
 }
 fillQuickDraft(values){
  this.entryDraft={...this.entryDraft,...values};
  const map={code:'e-code',barcode:'e-barcode',name:'e-name',invoice_price:'e-pz',shelf_price:'e-pl',cash:'e-cash',unit:'e-unit',quantity:'e-qty',note:'e-note'};
  for(const [k,id] of Object.entries(map)){const f=root.querySelector('#'+id);if(f)f.value=this.entryDraft[k]??''}
  root.querySelectorAll('.cash-choice').forEach(b=>{const selected=b.dataset.cash===this.entryDraft.cash;b.classList.toggle('is-selected',selected);b.setAttribute('aria-pressed',selected?'true':'false')});
  this.entryRequestId=null;this.quickPriceWarning();
 }
 pickEntryProduct(item){
  this.readQuickDraft();
  const x=this.entryDraft;
  const barcode=String(x.barcode||'').trim();
  if(this.entryBarcodeFallback&&barcode===this.entryBarcodeFallbackCode&&String(item.barcode||'').trim()&&String(item.barcode).trim()!==barcode){
   this.toast('Šai kataloga precei jau ir cits svītrkods. Lai izmantotu šo preci, vispirms pārbaudi un notīri ieskenēto svītrkodu.','warn');
   return;
  }
  const claim=this.entryBarcodeFallback&&barcode===this.entryBarcodeFallbackCode&&!String(item.barcode||'').trim();
  this.entryLinkedCatalogue=claim?{item_id:item.item_id,revision:Number(item.revision),code:item.code||'',name:item.name,invoice_price:item.invoice_price,barcode}:null;
  if(!claim)this.resetBarcodeFallback();
  const sameIdentity=String(x.code||'').trim()===String(item.code||'').trim()&&String(x.name||'').trim()===String(item.name||'').trim()&&(!x.barcode||String(x.barcode).trim()===String(item.barcode||'').trim());
  const keepPrice=sameIdentity&&Boolean(x.invoice_price||x.shelf_price);
  this.fillQuickDraft({code:item.code??'',name:item.name??'',invoice_price:keepPrice&&x.invoice_price?x.invoice_price:inputPz(item.invoice_price),shelf_price:keepPrice&&x.shelf_price?x.shelf_price:inputMoney(item.shelf_price),barcode:item.barcode||x.barcode||'',...(item.unit&&!this.entryUnitManual?{unit:item.unit}:{})});
  // Quantity is always user-owned and is never changed when choosing a catalogue item.
  this.entryCatalogueOpen=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entrySeq++;this.updateEntryResults(); // Keep scanned/selected item readable; do not summon the mobile keyboard.
 }
 quickPriceWarning(){
  const f=root.querySelector('#quick-entry-warning');if(!f)return;
  const pz=this.entryDraft.invoice_price,pl=this.entryDraft.shelf_price;
  if(this.entryLinkedCatalogue&&pz&&String(pz).replace(',','.')!==String(this.entryLinkedCatalogue.invoice_price).replace(',','.')){
   try{if(dec4(pz)!==dec4(this.entryLinkedCatalogue.invoice_price)){f.textContent='Mainīta PZ cena. Lai saglabātu svītrkoda piesaisti izvēlētajai precei, atjauno tās PZ cenu.';return}}catch{}
  }
  f.textContent=(['0','0.0','0.00','0,0','0,00'].includes(pz)||['0','0.0','0.00','0,0','0,00'].includes(pl))?'Cena 0,00 € nav atļauta.':(pz&&pl&&Number(safeNum(pl))<Number(safeNum(pz))?'Brīdinājums: plaukta cena ir mazāka par pavadzīmes cenu.':'');
 }
inventoryView(){return `<div class="layout-stack"><div class="toolbar"><div class="search-field has-clear-search">${icon('search',18)}<input id="search-input" ${autocompleteOff} placeholder="Kods, nosaukums vai svītrkods" value="${eattr(this.search)}" aria-label="Meklēt ievadītās preces pēc koda, nosaukuma vai svītrkoda"><button type="button" class="clear-entry-field clear-search-field" data-action="clear-search" aria-label="Notīrīt meklēšanu" title="Notīrīt">${icon('close',14)}</button></div><select class="field" id="cash-select" aria-label="Kase">${options(cashFilter,this.cash)}</select><select class="field" id="inventory-sort" aria-label="Kārtot preču sarakstu pēc">${options([{value:'recent',label:'Pievienošanas laiks'},{value:'alpha',label:'Nosaukums'},{value:'code',label:'Preces kods'},{value:'barcode',label:'Svītrkods'},{value:'quantity',label:'Daudzums'},{value:'unit',label:'Mērvienība'},{value:'invoice_price',label:'Pavadzīmes cena'},{value:'shelf_price',label:'Plaukta cena'},{value:'invoice_total',label:'Pavadzīmes summa'},{value:'shelf_total',label:'Plaukta summa'},{value:'entry_count',label:'Ievažu skaits'},{value:'cash',label:'Kase'}],this.inventorySort)}</select><select class="field sort-direction" id="inventory-direction" aria-label="Preču saraksta secība">${options([{value:'asc',label:'↑ Augoši'},{value:'desc',label:'↓ Dilstoši'}],this.inventoryDirection)}</select>${this.isAdmin?`<select class="field" id="inventory-user" aria-label="Ieraksta autors">${options([{value:'',label:'Visi lietotāji'},...this.users.map(u=>({value:u.id,label:u.display_name||u.email_address}))],this.inventoryUser)}</select>`:''}<label class="page-size">Rindas lapā <select class="field" id="inventory-page-size">${options([25,50,100],this.invPageSize)}</select></label></div>${this.inventoryTable()}</div>`}
 groupIsHighlighted(g){const h=this.lastSavedEntry;if(!h||Number(h.year)!==Number(this.year))return false;if(h.name&&g.name!==h.name)return false;if(h.code&&String(g.code||'')!==String(h.code))return false;for(const k of ['invoice_price','shelf_price']){if(h[k]!==undefined&&h[k]!==null&&String(g[k]??'')!==String(h[k])){if(Number(g[k])!==Number(h[k]))return false}}if(h.cash&&g.cash!==h.cash)return false;if(h.unit&&g.unit!==h.unit)return false;return true}
 groupIsUnread(g){return typeof g.has_unread==='boolean'?g.has_unread:Number(g.last_feed_id||0)>Number(this.inventorySeenCursor||0);}
 pulseInventorySpotlight(){
  const id=this.highlightEntryId;
  const groupIndex=this.inventory.findIndex(g=>this.groupIsHighlighted(g));
  const el=groupIndex>=0?root.querySelector('.group-row[data-i="'+groupIndex+'"]'):null;
  if(el){el.scrollIntoView({block:'center',behavior:'auto'});el.classList.add('spotlight-once');
    if(groupIndex>=0)root.querySelector('.compact-mobile-row[data-i="'+groupIndex+'"]')?.classList.add('spotlight-once');
    clearTimeout(this.spotlightTimer);this.spotlightTimer=setTimeout(()=>{
      root.querySelectorAll('.spotlight-once').forEach(n=>{n.classList.remove('spotlight-once');n.classList.add('spotlight-settled')});
      this.highlightEntryId=null;this.lastSavedEntry=null;
    },1750);
  }else{this.highlightEntryId=null;this.lastSavedEntry=null;}
 }
 detailsMarkup(){const arr=this.expandedDetails||[],g=this.inventory[this.expandedRow];
  return `<div class="expanded-wrap"><div class="expanded-title">Atsevišķās ievades (${arr.length})</div><div class="detail-scroll" role="region" aria-label="Atsevišķo preču ievadu tabula" tabindex="0"><div class="detail-grid"><div class="detail-inline detail-header" aria-hidden="true"><span>Kods</span><span>Nosaukums</span><span>Daudzums</span><span>Vien.</span><span>PZ cena</span><span>PL cena</span><span>PZ summa</span><span>PL summa</span><span>Kase</span><span>Autors / laiks</span><span>Darbības</span></div>${arr.map((d,i)=>`<div class="detail-record" data-entry-id="${eattr(d.entry_id)}"><div class="detail-inline"><span class="detail-code mono" title="${eattr(g?.code||'')}">${esc(g?.code||'—')}</span><span class="detail-name" title="${eattr(g?.name||'')}">${esc(g?.name||'Prece')}</span><span class="detail-qty mono">${formatQty(d.quantity)}</span><span class="detail-unit">${esc(unitLabel(d.unit))}</span><span class="detail-price-pz mono" title="${eattr(money(d.invoice_price??g?.invoice_price))}">${money(d.invoice_price??g?.invoice_price)}</span><span class="detail-price-pl mono" title="${eattr(d.shelf_price==null&&g?.shelf_price==null?'—':money(d.shelf_price??g?.shelf_price))}">${d.shelf_price==null&&g?.shelf_price==null?'—':money(d.shelf_price??g?.shelf_price)}</span><span class="detail-sum-pz mono" title="${eattr(money(d.invoice_total))}">${money(d.invoice_total)}</span><span class="detail-sum-pl mono" title="${eattr(d.shelf_total==null?'—':money(d.shelf_total))}">${d.shelf_total==null?'—':money(d.shelf_total)}</span><span class="detail-cash">${esc(cashLabel(g?.cash||''))}</span><span class="detail-author" title="${eattr((d.author_name||'Nav norādīts')+' · '+dateLV(d.recorded_at)+(d.barcode?' · Svītrkods: '+d.barcode:'')+(d.note?' · '+d.note:''))}">${esc(d.author_name||'Nav norādīts')} · ${dateLV(d.recorded_at)}${d.note?' · '+esc(d.note):''}</span><div class="detail-actions">${this.current?`<button class="btn small secondary" data-action="edit-inline-entry" data-i="${i}">${icon('edit',14)} Labot</button><button class="btn small danger" data-action="void-inline-entry" data-i="${i}" title="Anulēt">${icon('trash',14)}<span class="detail-action-caption">Anulēt</span></button>`:''}${this.isAdmin?`<button class="btn small secondary history-toggle" data-action="history-inline-entry" data-i="${i}" aria-expanded="${!!this.inlineHistory[d.entry_id]}" aria-label="${this.inlineHistory[d.entry_id]?'Sakļaut':'Izvērst'} ieraksta vēsturi">${icon('clock',14)} <span class="history-toggle-text">Vēsture</span><span class="history-toggle-chevron">${icon('chevron',13)}</span></button>`:''}</div></div>${this.inlineHistory[d.entry_id]?`<div class="detail-history">${this.historyMarkup(this.inlineHistory[d.entry_id])}</div>`:''}</div>`).join('')}</div></div></div>`;
 }
 historyMarkup(items){return (items||[]).map(r=>`<div class="history-record" role="row" title="${eattr((r.code||'')+' '+(r.name||'')+' '+(r.note||''))}"><span class="history-action" title="Notikuma tips">${esc(actionLV[r.action]||r.action||'Izmaiņa')}</span><span class="history-date" title="${eattr(dateLV(r.recorded_at))} · ${eattr(r.author_name||'Nav norādīts')}">${esc(dateCompactLV(r.recorded_at))}</span><span class="history-author" title="${eattr(r.author_name||'Nav norādīts')}">${esc(r.author_name||'—')}</span><span class="history-qty mono" title="Daudzums">${formatQty(r.quantity)} ${esc(unitLabel(r.unit))}</span><span class="history-money mono" title="Pavadzīmes un plaukta cena">PZ ${money(r.invoice_price)} · PL ${r.shelf_price==null?'—':money(r.shelf_price)}</span><span class="history-cash" title="Kase">${esc(cashLabel(r.cash||''))}</span><span class="history-note" title="${eattr(r.note||'')}">${esc(r.note||'')}</span></div>`).join('')||'<p>Vēsture nav pieejama.</p>'}
 inventoryTable(){const arr=Array.isArray(this.inventory)?this.inventory:[];
  const rows=arr.map((r,i)=>`<tr class="group-row ${this.expandedRow===i?'expanded':''}" data-action="details" data-i="${i}" role="button" tabindex="0" aria-expanded="${this.expandedRow===i}"><td class="expand-cell"><span class="expand-icon">${icon('chevron',15)}</span></td><td class="code mono">${esc(r.code||'—')}</td><td class="name-cell" title="${eattr(r.name)}">${esc(r.name)}</td><td class="code mono barcode-cell" title="${eattr(r.barcode||'')}">${esc(r.barcode||'—')}</td><td class="right mono">${formatQty(r.quantity)}</td><td>${esc(unitLabel(r.unit))}</td><td class="right mono">${money(r.invoice_price)}</td><td class="right mono">${r.shelf_price==null?'—':money(r.shelf_price)}</td><td class="right mono">${money(r.invoice_total)}</td><td class="right mono">${money(r.shelf_total)}</td><td class="cash-cell">${esc(cashLabel(r.cash))}</td></tr>${this.expandedRow===i?`<tr class="details-row"><td colspan="11">${this.detailsMarkup()}</td></tr>`:''}`).join('');
  return `<section class="card"><div class="panel-title"><h2>Ievadītās preces</h2><span class="tag">${this.year}. gads</span></div>${arr.length?`<div class="table-wrap inventory-table-scroll" role="region" aria-label="Preču saraksta tabula; mazākos ekrānos ritināma horizontāli" tabindex="0"><table class="data-table inventory-table"><colgroup><col style="width:32px"><col style="width:91px"><col style="width:139px"><col style="width:124px"><col style="width:89px"><col style="width:62px"><col style="width:137px"><col style="width:137px"><col style="width:147px"><col style="width:147px"><col style="width:95px"></colgroup><thead><tr><th aria-label="Izvērst"></th><th>ID / kods</th><th>Nosaukums</th><th>Svītrkods</th><th class="right">Daudzums</th><th>Vien.</th><th class="right">PZ cena</th><th class="right">PL cena</th><th class="right">PZ summa</th><th class="right">PL summa</th><th>Kase</th></tr></thead><tbody>${rows}</tbody></table></div><div class="mobile-rows"><div class="mobile-list">${arr.map((r,i)=>`<div><button class="mobile-card compact-mobile-row" data-action="details" data-i="${i}" aria-expanded="${this.expandedRow===i}"><span class="compact-code mono">${esc(r.code||'—')}</span><span class="compact-name" title="${eattr(r.name)}">${esc(r.name)}</span><span class="compact-qty mono">${formatQty(r.quantity)} ${esc(unitLabel(r.unit))}</span><span class="compact-money mono">PZ ${money(r.invoice_price)} · PL ${r.shelf_price==null?'—':money(r.shelf_price)}</span><span class="compact-chevron">${icon('chevron',13)}</span></button>${this.expandedRow===i?this.detailsMarkup():''}</div>`).join('')}</div></div>`:`<div class="empty-state"><strong>Šajā atlasē nav ierakstu.</strong></div>`}<div class="table-footer"><span>${arr.length?this.offset+1:0}–${this.offset+arr.length} (rādītas ${arr.length})</span>${this.pageFooter(this.invPageSize)}</div></section>`;
 }
 catalogueView(){const arr=Array.isArray(this.catalogue)?this.catalogue:[];return `<div class="layout-stack"><div class="toolbar"><div class="search-field has-clear-search">${icon('search',18)}<input id="search-input" ${autocompleteOff} value="${eattr(this.search)}" placeholder="Kods un/vai nosaukums, svītrkods" aria-label="Meklēt preču katalogā"><button type="button" class="clear-entry-field clear-search-field" data-action="clear-search" aria-label="Notīrīt meklēšanu" title="Notīrīt">${icon('close',14)}</button></div><select class="field" id="catalogue-sort" aria-label="Kārtot katalogu pēc">${options([{value:'alpha',label:'Nosaukums'},{value:'recent',label:'Pievienošanas laiks'},{value:'code',label:'Preces kods'},{value:'barcode',label:'Svītrkods'},{value:'invoice_price',label:'Pavadzīmes cena'},{value:'shelf_price',label:'Plaukta cena'},{value:'unit',label:'Mērvienība'},{value:'source_year',label:'Avota gads'}],this.catalogueSort)}</select><select class="field sort-direction" id="catalogue-direction" aria-label="Kataloga secība">${options([{value:'asc',label:'↑ Augoši'},{value:'desc',label:'↓ Dilstoši'}],this.catalogueDirection)}</select><label class="page-size">Rindas lapā <select class="field" id="catalogue-page-size">${options([25,50,100],this.catPageSize)}</select></label>${this.isAdmin?`<button class="btn secondary" data-action="xlsx-import">${icon('upload',17)} Pievienot kataloga preces no faila</button><button class="btn primary" data-action="new-cat">${icon('plus')} Jauna prece</button>`:''}</div><div class="card"><div class="panel-title"><h2>Preču katalogs</h2></div>${arr.length?`<div class="table-wrap"><table class="data-table catalogue-table"><colgroup><col style="width:128px"><col><col style="width:95px"><col style="width:95px"><col style="width:178px"><col style="width:115px"><col style="width:69px"><col style="width:126px"></colgroup><thead><tr><th>Kods</th><th>Nosaukums</th><th class="right">PZ cena</th><th class="right">PL cena</th><th>Svītrkods</th><th>Mērvienība</th><th>Gads</th><th></th></tr></thead><tbody>${arr.map((r,i)=>`<tr><td class="code mono">${esc(r.code||'—')}</td><td class="name-cell">${esc(r.name)}</td><td class="right mono">${money(r.invoice_price)}</td><td class="right mono">${r.shelf_price==null?'—':money(r.shelf_price)}</td><td class="mono">${esc(r.barcode||'—')}</td><td>${esc(unitLabel(r.unit)||'—')}</td><td>${esc(r.source_year||'—')}</td><td><button class="btn small secondary catalogue-edit-button" data-action="${this.isAdmin?'edit-cat':'see-cat'}" data-i="${i}">${this.isAdmin?`${icon('edit',15)} Labot`:'Skatīt'}</button></td></tr>`).join('')}</tbody></table></div><div class="mobile-rows"><div class="mobile-list">${arr.map((r,i)=>`<button class="mobile-card compact-mobile-row catalogue-mobile-row" data-action="${this.isAdmin?'edit-cat':'see-cat'}" data-i="${i}"><span class="compact-code mono">${esc(r.code||'—')}</span><span class="compact-name" title="${eattr(r.name)}">${esc(r.name)}</span><span class="compact-money mono">PZ ${compactMoney(r.invoice_price)} · PL ${compactMoney(r.shelf_price)}</span><span class="compact-chevron">${icon('chevron',13)}</span></button>`).join('')}</div></div>`:`<div class="empty-state"><strong>Nav atrastu preču</strong><span>Mēģiniet citu nosaukumu vai kodu.</span></div>`}<div class="table-footer"><span>${arr.length?this.offset+1:0}–${this.offset+arr.length} (rādītas ${arr.length})</span>${this.pageFooter(this.catPageSize)}</div></div></div>`;}
 dailyLineMarkup(rows){
  if(!rows.length)return '<p class="lookup-empty">Šim gadam nav datu.</p>';
  this.dailyChartRows=rows;
  return `<div id="daily-line-chart" class="daily-line-responsive">${this.dailyLineSvg(rows,360)}</div>`;
 }
 dailyLineSvg(rows,availableWidth){
  const width=Math.max(200,Math.floor(availableWidth)),height=width<400?202:236;
  const left=39,right=13,top=15,bottom=36,plotWidth=width-left-right;
  const count=rows.length;
  const max=Math.max(1,...rows.map(r=>Number(r.entry_count)||0));
  const tickStep=Math.max(1,Math.ceil(max/4)),axisMax=Math.ceil(max/tickStep)*tickStep;
  const x=i=>count===1?left+plotWidth/2:left+i*plotWidth/(count-1);
  const y=n=>top+(height-top-bottom)*(1-Number(n)/axisMax);
  const polyline=rows.map((r,i)=>`${x(i).toFixed(1)},${y(r.entry_count||0).toFixed(1)}`).join(' ');
  const grid=Array.from({length:Math.floor(axisMax/tickStep)+1},(_,i)=>{
   const n=i*tickStep,yy=y(n);
   return `<line x1="${left}" y1="${yy}" x2="${width-right}" y2="${yy}" stroke="#e1e8ec"/><text x="${left-9}" y="${yy+4}" text-anchor="end" font-size="11" fill="#65727b">${n}</text>`;
  }).join('');
  const labelCount=Math.min(count,Math.max(2,Math.floor(plotWidth/82)+1));
  const labelIndexes=new Set(Array.from({length:labelCount},(_,i)=>count===1?0:Math.round(i*(count-1)/(labelCount-1))));
  const dateLabels=rows.map((r,i)=>{
   if(!labelIndexes.has(i))return '';
   const day=String(r.day||''),label=/^\d{4}-\d{2}-\d{2}$/.test(day)?`${day.slice(8)}.${day.slice(5,7)}.`:day;
   return `<text x="${x(i)}" y="${height-11}" text-anchor="middle" font-size="11" fill="#65727b">${esc(label)}</text>`;
  }).join('');
  const pointStep=Math.max(1,Math.ceil(count/65));
  const markers=rows.map((r,i)=>i%pointStep!==0&&i!==count-1?'':`<circle cx="${x(i)}" cy="${y(r.entry_count||0)}" r="${count>45?2:3.2}" fill="#406f8a"><title>${esc(r.day)}: ${esc(r.entry_count)} ieraksti</title></circle>`).join('');
  return `<svg class="daily-line" width="100%" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Līnijas diagramma — dienā ievadīto ierakstu skaits"><g>${grid}</g><polyline fill="none" stroke="#406f8a" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${polyline}"/>${markers}${dateLabels}</svg>`;
 }
 observeDailyChart(){
  const target=root.querySelector('#daily-line-chart');if(!target)return;
  const render=()=>{
   if(!target.isConnected)return;
   const width=Math.floor(target.getBoundingClientRect().width);
   if(width<150||width===this.dailyChartWidth)return;
   this.dailyChartWidth=width;
   target.innerHTML=this.dailyLineSvg(this.dailyChartRows,width);
  };
  render();
  if(typeof ResizeObserver!=='undefined'){
   this.dailyChartObserver=new ResizeObserver(render);
   this.dailyChartObserver.observe(target);
  }
 }
 statsView(){const s=this.stats||{},allDays=this.daily||[];const first=allDays.findIndex(d=>Number(d.entry_count)>0),last=allDays.findLastIndex(d=>Number(d.entry_count)>0),daily=first<0?[]:allDays.slice(first,last+1);
  const yearsAvailable=this.inventoryYears?.length?this.inventoryYears:[this.config.active_year];
  return `<div class="layout-stack"><div class="toolbar"><label class="page-size">Gads <select class="field" id="stats-year">${options(yearsAvailable,this.year)}</select></label><label class="page-size">Kase <select class="field" id="stats-cash">${options(cashFilter,this.statsCash)}</select></label></div><div class="kpi-row stats-kpi-row" aria-label="Inventarizācijas rādītāji"><section class="card kpi stats-kpi-count"><div class="meta">Ievades ieraksti</div><div class="value mono">${esc(s.entry_count??'—')}</div></section><section class="card kpi stats-kpi-count"><div class="meta">Unikālās pozīcijas</div><div class="value mono">${esc(s.group_count??'—')}</div></section>${this.isAdmin?`<section class="card kpi stats-kpi-money"><div class="meta">Plauktu summa</div><div class="value mono">${money(s.shelf_total)}</div></section><section class="card kpi stats-kpi-money"><div class="meta">Pavadzīmju summa</div><div class="value mono">${money(s.invoice_total)}</div></section><section class="card kpi stats-kpi-money stats-kpi-balance"><div class="meta">Bilance (PL − PZ)</div><div class="value mono">${signedMoney(s.difference)}</div></section>`:''}</div>${this.isAdmin?'<p class="stats-kpi-note">Kopsummas redzamas tikai administratoram.</p>':''}<section class="card panel"><div class="panel-title"><h2>Dienā pievienoto ierakstu skaits</h2></div><div class="chart-period">${daily.length?`${esc(daily[0].day)} – ${esc(daily[daily.length-1].day)}`:`${esc(this.year)}. gadā nav ievadītu ierakstu`}</div><p class="tip">Ievades ierakstu skaits pēc Latvijas laika.</p>${this.dailyLineMarkup(daily)}</section>${this.diagnosticsView()}</div>`;
 }

 filteredUsers(){
  return this.users.map((user,index)=>({user,index})).filter(({user})=>{
   if(this.userStatusFilter==='active'&&!user.active)return false;
   if(this.userStatusFilter==='inactive'&&user.active)return false;
   return true;
  });
 }
 userTableRows(){
  const users=this.filteredUsers();
  if(!users.length)return '<tr><td colspan="6" class="empty-users">Nav lietotāju, kas atbilst izvēlētajiem filtriem.</td></tr>';
  return users.map(({user:u,index:i})=>`<tr><td><strong>${esc(u.display_name||'—')}</strong>${u.id===this.me?.id?' <span class="user-self">Tavs konts</span>':''}</td><td>${esc(u.email_address||'—')}</td><td>${u.role==='admin'?'Administrators':'Lietotājs'}</td><td><span class="user-status ${u.active?'is-active':'is-inactive'}">${u.active?'Aktīvs':'Deaktivizēts'}</span></td><td class="mono">${this.userCounts[u.id]??0}</td><td class="user-actions"><button type="button" class="btn small secondary" data-action="edit-user" data-i="${i}">Labot</button>${u.id!==this.me?.id?`<button type="button" class="btn small ${u.active?'danger':'secondary'}" data-action="toggle-user" data-i="${i}">${u.active?'Deaktivizēt':'Aktivizēt'}</button>`:''}</td></tr>`).join('');
 }
  userMobileCards(){
  const users=this.filteredUsers();
  if(!users.length)return '<div class="empty-users" role="status">Nav lietotāju, kas atbilst izvēlētajiem filtriem.</div>';
  return `<div class="users-mobile-list">${users.map(({user:u,index:i})=>`<article class="user-mobile-card" aria-label="Lietotājs ${eattr(u.display_name||u.email_address||'bez vārda')}"><div class="user-mobile-top"><div class="user-mobile-identity"><strong>${esc(u.display_name||'—')}</strong>${u.id===this.me?.id?' <span class="user-self">Tavs konts</span>':''}<div class="user-mobile-email">${esc(u.email_address||'—')}</div></div><span class="user-status ${u.active?'is-active':'is-inactive'}">${u.active?'Aktīvs':'Deaktivizēts'}</span></div><div class="user-mobile-bottom"><span class="user-mobile-role">${u.role==='admin'?'Administrators':'Lietotājs'} · ${this.userCounts[u.id]??0} ieraksti</span><div class="user-actions"><button type="button" class="btn small secondary" data-action="edit-user" data-i="${i}">Labot</button>${u.id!==this.me?.id?`<button type="button" class="btn small ${u.active?'danger':'secondary'}" data-action="toggle-user" data-i="${i}">${u.active?'Deaktivizēt':'Aktivizēt'}</button>`:''}</div></div></article>`).join('')}</div>`;
 }
 refreshUserRows(){
  const body=root.querySelector('#users-table-body');if(body)body.innerHTML=this.userTableRows();
  const mobile=root.querySelector('#users-mobile-list');if(mobile)mobile.innerHTML=this.userMobileCards();
  const count=root.querySelector('#users-count');if(count)count.textContent=`Rādīti ${this.filteredUsers().length} no ${this.users.length} lietotājiem`;
 }
 anomalyActionEntry(button){
  if(button.dataset.related){
   for(const finding of this.diagnostics?.findings||[]){
    const item=(finding.related_entries||[]).find(r=>String(r.entry_id)===button.dataset.related);
    if(item)return item;
   }
   return null;
  }
  return this.diagnostics?.findings?.[Number(button.dataset.i)];
 }
 anomalyIsDone(f){return !!(f?.reviewed||f?.locallyResolved)}
 anomalyKey(f){return f?String(f.entry_id)+'|'+String(f.rule_code):''}
 anomalyIsPending(f){return this.anomalyPendingKeys.has(this.anomalyKey(f))}
 anomalyPatchRow(index){
  const finding=this.diagnostics?.findings?.[index];if(!finding)return;
  const old=root.querySelector(`.anomaly-entry-row[data-finding-index="${index}"]`);
  if(!old)return;
  const template=document.createElement('template');template.innerHTML=this.anomalyRowMarkup({...finding,findingIndex:index});
  old.replaceWith(template.content.firstElementChild);
 }
 syncAnomalyReviewControls(){
  const button=root.querySelector('[data-action="anomaly-accept-selected"]');
  if(button){button.disabled=!this.anomalySelections.size;button.classList.toggle('is-bulk-ready',!!this.anomalySelections.size);button.innerHTML=`${icon('check',15)} Pārbaudīts (${this.anomalySelections.size})`;}
  // A group-level check must also update its visible member inputs, without
  // rebuilding or replacing the inspected rows.
  for(const input of root.querySelectorAll('input[data-anomaly-select]')){
   const finding=this.diagnostics?.findings?.[Number(input.dataset.anomalySelect)];
   if(finding){input.checked=this.anomalySelections.has(this.anomalyKey(finding));input.disabled=this.anomalyIsPending(finding)||this.anomalyIsDone(finding);}
  }
  const summary=root.querySelector('#anomaly-summary-count');
  if(summary){const d=this.diagnostics||{};summary.textContent=`${d.finding_count??0} aktīvas${Number(d.accepted_count)>0?' · '+d.accepted_count+' apstiprinātas':''}`;}
  for(const [i,group] of (this.anomalyDisplayedGroups||this.anomalyGroups()).entries()){
   const host=root.querySelector(`.anomaly-group[data-anomaly-group-index="${i}"] .anomaly-group-header .anomaly-check`);
   if(!host)continue;
   const active=group.primary.filter(index=>{const f=(this.diagnostics?.findings||[])[index];return f&&!this.anomalyIsDone(f)&&!this.anomalyIsPending(f)});
   if(!active.length){const pending=group.primary.some(i=>this.anomalyIsPending((this.diagnostics?.findings||[])[i]));host.innerHTML=pending?'<span class="anomaly-context-marker" aria-label="Apstrādā">…</span>':'<span class="anomaly-context-marker is-reviewed" aria-label="Visi pārbaudīti">✓</span>';continue;}
   const selected=active.every(index=>{const f=(this.diagnostics?.findings||[])[index];return this.anomalySelections.has(f.entry_id+'|'+f.rule_code)});
   const input=host.querySelector('input[data-anomaly-group]');
   if(input)input.checked=selected;
   else host.innerHTML=`<input type="checkbox" data-anomaly-group="${i}" aria-label="Atlasīt visus saistītos anomāliju ierakstus" ${selected?'checked':''}>`;
  }
 }
 markAnomalyDone(indices,resolved=false){
  for(const index of indices){
   const f=this.diagnostics?.findings?.[index];if(!f||this.anomalyIsDone(f))continue;
   if(resolved)f.locallyResolved=true;else f.reviewed=true;
   const key=f.entry_id+'|'+f.rule_code;this.anomalySelections.delete(key);
   if(this.diagnostics.finding_count!=null)this.diagnostics.finding_count=Math.max(0,Number(this.diagnostics.finding_count)-1);
   if(!resolved)this.diagnostics.accepted_count=Number(this.diagnostics.accepted_count||0)+1;
   this.anomalyPatchRow(index);
  }
  this.syncAnomalyReviewControls();
 }
 async acceptVisibleAnomalies(indices){
  const source=this.diagnostics,year=Number(this.year);
  if(!source||!Array.isArray(source.findings))return;
  const selected=[...new Set(indices)].filter(i=>{const f=source.findings[i];return f&&!this.anomalyIsDone(f)&&!this.anomalyIsPending(f)});
  if(!selected.length)return;
  const payload=selected.map(i=>{const f=source.findings[i];return {entry_id:f.entry_id,rule_code:f.rule_code}});
  const keys=payload.map(this.anomalyKey.bind(this));
  for(const key of keys){this.anomalyPendingKeys.add(key);this.anomalySelections.delete(key)}
  for(const i of selected)this.anomalyPatchRow(i);
  this.syncAnomalyReviewControls();
  try{
   await this.api.acceptAnomalies(year,payload);
   if(this.section==='stats'&&Number(this.year)===year&&this.diagnostics?.findings){
    const currentIndexes=this.diagnostics.findings.flatMap((f,i)=>keys.includes(this.anomalyKey(f))?[i]:[]);
    // Mark after clearing pending; success remains visible as green in the same row.
    for(const key of keys)this.anomalyPendingKeys.delete(key);
    this.markAnomalyDone(currentIndexes);
   }
   this.toast(payload.length===1?'Pārbaude saglabāta audita vēsturē.':`${payload.length} pārbaudes saglabātas audita vēsturē.`);
  }catch(error){
   this.toast('Pārbaudi neizdevās saglabāt: '+(error?.message||'savienojuma kļūda'),'error');
  }finally{
   for(const key of keys)this.anomalyPendingKeys.delete(key);
   if(this.section==='stats'&&Number(this.year)===year&&this.diagnostics?.findings){
    for(const [i,f] of this.diagnostics.findings.entries())if(keys.includes(this.anomalyKey(f)))this.anomalyPatchRow(i);
    this.syncAnomalyReviewControls();
   }
  }
 }
 async reconcileAnomalyEdit(payload,result){
  // Only mutate existing anomaly rows. The rest of the statistics page keeps
  // DOM identity, scroll and selected checkboxes while the edit is assessed.
  if(this.section!=='stats'||!this.diagnostics)return;
  const id=String(payload.p_entry_id||'');if(!id)return;
  const original=this.diagnostics,originalYear=Number(this.year);
  let fresh=null;
  try{fresh=await this.api.inventoryAnomalies(Number(this.year),this.statsCash,this.anomalyShowApproved)}
  catch(error){this.toast('Labojums saglabāts, bet anomāliju statusu nevarēja pārbaudīt: '+(error?.message||'savienojuma kļūda'),'warn')}
  if(this.section!=='stats'||this.diagnostics!==original||Number(this.year)!==originalYear)return;
  const qty=dec2(payload.p_quantity),pz=dec4(payload.p_invoice_price),pl=dec2(payload.p_shelf_price);
  const total=scaled=>(scaled<0n?'-':'')+String((scaled<0n?-scaled:scaled)/100n)+'.'+String((scaled<0n?-scaled:scaled)%100n).padStart(2,'0');
  const edited={entry_id:id,event_id:result?.event_id||undefined,revision:result?.revision,
   code:payload.p_code,name:payload.p_name,barcode:payload.p_barcode,
   quantity:payload.p_quantity,unit:payload.p_unit,invoice_price:payload.p_invoice_price,
   shelf_price:payload.p_shelf_price,invoice_total:total((qty*pz+5000n)/10000n),
   shelf_total:total((qty*pl+50n)/100n),cash:payload.p_cash,note:payload.p_note,
   author_name:this.me?.display_name||'Nav norādīts',recorded_at:new Date().toISOString()};
  const current=this.diagnostics.findings||[],matching=[];
  for(let i=0;i<current.length;i++){
   const f=current[i],affects=String(f.entry_id)===id||(f.related_entries||[]).some(r=>String(r.entry_id)===id);
   if(affects){
    const newer=fresh?.findings?.find(candidate=>String(candidate.entry_id)===String(f.entry_id)&&candidate.rule_code===f.rule_code);
    if(String(f.entry_id)===id)Object.assign(f,edited);
    if(newer)Object.assign(f,newer);
    matching.push({index:i,persists:!!newer});
   }
   for(const context of f.related_entries||[])if(String(context.entry_id)===id)Object.assign(context,edited);
  }
  // A full finding response has a 150-row cap. Do not label a missing rule
  // resolved if the cap prevents proving that it is absent.
  const reliable=!!fresh&&Array.isArray(fresh.findings)&&fresh.findings.length<150;
  for(const {index,persists} of matching){
   this.anomalyPatchRow(index);
   if(!persists&&reliable)this.markAnomalyDone([index],true);
  }
  for(const row of root.querySelectorAll('.anomaly-entry-row[data-context-only="true"]')){
   if(row.dataset.entryId!==id||Number(row.dataset.recordYear||this.year)!==Number(this.year))continue;
   const context=(this.diagnostics.findings||[]).flatMap(f=>f.related_entries||[]).find(r=>String(r.entry_id)===id);
   const template=document.createElement('template');template.innerHTML=this.anomalyRowMarkup({...edited,...(context||{}),findingIndex:-1,contextOnly:true});
   row.replaceWith(template.content.firstElementChild);
  }
  if(!reliable&&matching.length)this.toast('Rinda atjaunināta. Pārbaudes statusam nepieciešama pilna diagnostikas pārlāde.','warn');
  this.refreshSidebarFinance(true).catch(()=>{});
 }
 anomalyGroups(){
  const findings=this.diagnostics?.findings||[],groups=new Map();
  findings.forEach((finding,index)=>{
   const groupId=String(finding.rule_code||'')+'|'+String(finding.group_key||finding.entry_id||index);
   if(!groups.has(groupId))groups.set(groupId,{id:groupId,issue:finding.issue,advice:finding.advice,rule: finding.rule_code,items:new Map(),primary:[]});
   const group=groups.get(groupId);
   group.primary.push(index);
   group.items.set(String(finding.year||this.year)+'|'+String(finding.entry_id),{...finding,findingIndex:index});
  });
  for(const group of groups.values()){
   for(const index of group.primary){
    const f=findings[index];
    for(const related of [...(Array.isArray(f.related_entries)?f.related_entries:[])].sort((a,b)=>Number(a.year||this.year)-Number(b.year||this.year))){
     if(group.items.size>=24)break;
     const key=String(related.year||this.year)+'|'+String(related.entry_id);
     if(!group.items.has(key))group.items.set(key,{...related,findingIndex:-1,contextOnly:true});
    }
   }
  }
  return [...groups.values()];
 }
 anomalyRowMarkup(row,group){
  const idx=row.findingIndex,flagged=idx>=0,accepted=this.anomalyIsDone(row),resolved=!!row.locallyResolved,pending=this.anomalyIsPending(row);
  const rowYear=Number(row.year||this.year);const historical=rowYear!==Number(this.year);
  const canWrite=!historical&&this.current&&Number(this.year)===Number(this.config.active_year)&&!this.config.year_closed;
  const label=historical?`${rowYear}. gada atskaites ieraksts`:flagged?(resolved?'Novērsts ar labojumu':accepted?'Pārbaudīts — atbilst':'Jāpārbauda'):'Atskaites ieraksts';
  const priceValue=v=>v==null?'—':money(v);
  return `<div class="anomaly-entry-row ${accepted?'anomaly-reviewed':''} ${resolved?'anomaly-resolved':''} ${historical?'anomaly-previous-year':''} ${flagged?'anomaly-flagged':'anomaly-context'}" data-entry-id="${eattr(row.entry_id)}" data-record-year="${rowYear}" ${flagged?`data-finding-index="${idx}"`:'data-context-only="true"'}>
    <div class="anomaly-check">${flagged&&!accepted?`<input type="checkbox" data-anomaly-select="${idx}" aria-label="Atlasīt ${eattr(row.name||'ierakstu')} (${eattr(row.rule_code)})" ${this.anomalySelections.has(row.entry_id+'|'+row.rule_code)?'checked':''} ${pending?'disabled':''}>`:'<span class="anomaly-context-marker" aria-hidden="true">•</span>'}</div>
    <div class="anomaly-entry-content">
      <div class="anomaly-entry-summary"><span class="anomaly-entry-code mono" title="${eattr(row.code||'')}">${esc(row.code||'—')}</span><strong class="anomaly-entry-name" title="${eattr(row.name)}">${esc(row.name||'Bez nosaukuma')}</strong><span class="anomaly-entry-barcode mono" title="${eattr(row.barcode||'')}">${esc(row.barcode||'—')}</span><span class="anomaly-entry-qty mono">${formatQty(row.quantity)}</span><span class="anomaly-entry-unit">${esc(unitLabel(row.unit)||'—')}</span><span class="anomaly-entry-pz-price mono">${priceValue(row.invoice_price)}</span><span class="anomaly-entry-pl-price mono">${priceValue(row.shelf_price)}</span><span class="anomaly-entry-pz-total mono">${priceValue(row.invoice_total)}</span><span class="anomaly-entry-pl-total mono">${priceValue(row.shelf_total)}</span><span class="anomaly-entry-author" title="${eattr(row.author_name||'Nav norādīts')} · ${eattr(dateLV(row.recorded_at))}"><span class="anomaly-author-name">${historical?`<span class="anomaly-record-year">${rowYear}. g. · </span>`:''}${esc(row.author_name||'Nav norādīts')}</span><time class="anomaly-author-time" datetime="${eattr(row.recorded_at||'')}">${esc(dateLV(row.recorded_at))}</time></span></div>
      <div class="anomaly-mobile-preview"><span class="mono">${esc(row.code||'—')}</span><strong>${esc(row.name||'Bez nosaukuma')}</strong><span>${formatQty(row.quantity)} ${esc(unitLabel(row.unit))}</span><span>PZ ${priceValue(row.invoice_price)} · PL ${priceValue(row.shelf_price)}</span><span class="anomaly-mobile-barcode">Svītrkods: <span class="mono">${esc(row.barcode||'—')}</span></span><span class="anomaly-mobile-author">${esc(row.author_name||'Nav norādīts')} · ${esc(dateLV(row.recorded_at))}</span></div>
      <div class="anomaly-entry-meta">${historical?`<span class="anomaly-year-tag">${rowYear}. gads · iepriekšējā inventarizācija</span> `:''}${esc(label)}${row.cash?' · '+esc(cashLabel(row.cash)):''}${row.note?' · '+esc(row.note):''}</div>
    </div>
    <div class="anomaly-actions">
     ${canWrite?`<button class="btn small anomaly-edit-btn" data-action="anomaly-edit" ${flagged?`data-i="${idx}"`:`data-related="${eattr(row.entry_id)}"`} title="Labot">${icon('edit',15)} Labot</button>`:''}
     ${flagged?`<button class="btn small anomaly-accept-button ${accepted?'is-accepted':''} ${pending?'is-processing':''}" data-action="anomaly-accept" data-i="${idx}" aria-pressed="${accepted?'true':'false'}" title="${resolved?'Neatbilstība novērsta ar labojumu; manuāla apstiprinājuma nav':accepted?'Pārbaude reģistrēta audita vēsturē':'Atzīmēt kā pārbaudītu un atbilstošu'}" ${accepted||pending||!canWrite?'disabled':''}>${pending?'Apstrādā':`${icon('check',15)} Pārbaudīts`}</button>`:''}
     ${canWrite?`<button class="btn small danger" data-action="anomaly-void" ${flagged?`data-i="${idx}"`:`data-related="${eattr(row.entry_id)}"`}>${icon('trash',15)} Anulēt</button>`:''}
     <button class="btn small secondary" data-action="diagnostic-open" ${flagged?`data-i="${idx}"`:`data-related="${eattr(row.entry_id)}"`}>Apskatīt sarakstā</button>
    </div>
   </div>`;
 }
 anomalyGroupMarkup(group,index){
  const findings=(this.diagnostics?.findings||[]);
  const active=group.primary.filter(i=>findings[i]&&!this.anomalyIsDone(findings[i])&&!this.anomalyIsPending(findings[i]));
  const allSelected=active.length>0&&active.every(i=>this.anomalySelections.has(findings[i].entry_id+'|'+findings[i].rule_code));
  return `<article class="anomaly-group" data-anomaly-group-index="${index}"><div class="anomaly-group-header"><label class="anomaly-check">${active.length?`<input data-anomaly-group="${index}" type="checkbox" aria-label="Atlasīt visus saistītos anomāliju ierakstus" ${allSelected?'checked':''}>`:`<span class="anomaly-context-marker">✓</span>`}</label><div class="anomaly-group-topic"><span class="diagnostic-scope">${esc(group.rule||'Anomālija')}</span><strong>${esc(group.issue||'Iespējama neatbilstība')}</strong><span class="anomaly-explanation">${esc(group.advice||'')}</span>${group.rule==='ANO-06Y'?`<span class="anomaly-historical-explanation">Salīdzinājums: ${this.year}. un ${this.year-1}. gada inventarizācijas</span>`:''}</div><span class="anomaly-group-count">${group.items.size} ${group.items.size===1?'ieraksts':'ieraksti'}</span></div>
    <div class="anomaly-group-entries"><div class="anomaly-entry-columns" aria-hidden="true"><span>Kods</span><span>Nosaukums</span><span>Svītrkods</span><span class="right">Daudzums</span><span>Vien.</span><span class="right">PZ cena</span><span class="right">PL cena</span><span class="right">PZ summa</span><span class="right">PL summa</span><span>Autors / laiks</span></div>${[...group.items.values()].map(r=>this.anomalyRowMarkup(r,group)).join('')}</div></article>`;
 }
 diagnosticsView(){
  if(Number(this.year)<2026)return '<section class="card panel"><div class="panel-title"><h2>Datu diagnostika</h2></div><p class="tip">Vēsturisko inventarizācijas gadu (pirms 2026) datu diagnostika ir izslēgta.</p></section>';
  if(this.diagnosticError)return `<section class="card panel"><div class="panel-title"><h2>Datu diagnostika</h2></div><div class="notice error">${esc(this.diagnosticError)}</div></section>`;
  const data=this.diagnostics;if(!data)return '';
  const inv=data.inventory||{},cat=data.catalogue||{};
  const metric=(label,value)=>`<div class="diagnostic-metric"><span>${esc(label)}</span><strong class="mono">${esc(value==null?'—':formatCount(value))}</strong></div>`;
  const block=(title,subtitle,rows)=>`<section class="card panel diagnostic-card"><div class="panel-title"><h2>${esc(title)}</h2></div><p class="tip diagnostic-sub">${esc(subtitle)}</p><div class="diagnostic-metrics">${rows.map(r=>metric(...r)).join('')}</div></section>`;
  const findings=Array.isArray(data.findings)?data.findings:[];
  this.anomalyDisplayedGroups=this.anomalyGroups();
  const inventoryMetrics=[['Aktīvie ieraksti',inv.entries],['Unikālās pozīcijas',inv.positions],['Ar preces kodu',inv.with_code],['Ar svītrkodu',inv.with_barcode],['Ar PL cenu',inv.with_shelf_price],['Ar mērvienību',inv.with_unit],['Bez koda un svītrkoda',inv.without_both],['Anulēti',inv.voided]];
  const catalogueMetrics=[['Aktīvās preces',cat.items],['Ar preces kodu',cat.with_code],['Ar svītrkodu',cat.with_barcode],['Ar PL cenu',cat.with_shelf_price],['Ar mērvienību',cat.with_unit],['Bez koda un svītrkoda',cat.without_both]];
  return `<section class="admin-diagnostics" aria-label="Datu diagnostika"><div class="diagnostic-pair">${block('Inventarizācijas ieraksti',`${data.year}. gada spēkā esošie ieraksti`,inventoryMetrics)}${block('Katalogs',`Kataloga aizpildījums · nav atkarīgs no kases`,catalogueMetrics)}</div>
   <section class="card panel diagnostic-card"><div class="panel-title"><h2>Datu anomālijas</h2><span class="tag" id="anomaly-summary-count">${esc(data.finding_count??0)} aktīvas${Number(data.accepted_count)>0?' · '+esc(data.accepted_count)+' apstiprinātas':''}</span></div>
   <p class="tip diagnostic-sub">Tiek analizēti tikai izvēlētā gada inventarizācijas ieraksti. Anomālijas ir pārbaudāmi signāli, nevis automātiski labojumi.</p>
   <div class="anomaly-toolbar"><button class="btn anomaly-accept-button small ${this.anomalySelections.size?'is-bulk-ready':''}" type="button" data-action="anomaly-accept-selected" ${this.anomalySelections.size?'':'disabled'}>${icon('check',15)} Pārbaudīts (${this.anomalySelections.size})</button><label class="switches"><input type="checkbox" id="anomaly-show-accepted" ${this.anomalyShowApproved?'checked':''}> Rādīt arī apstiprinātās</label></div>
   ${findings.length?`<div class="diagnostic-issues">${this.anomalyDisplayedGroups.map((group,index)=>this.anomalyGroupMarkup(group,index)).join('')}</div>${findings.length>=150?'<p class="tip">Šobrīd parādīti pirmie 150 atradumi. Lai pārbaudītu pārējos, vispirms apstrādā šos un pārlādē statistiku.</p>':''}`:'<div class="notice info">Aktīvu anomāliju nav.</div>'}
   </section></section>`;
 }
 async exportInventoryData(){
  if(!this.isAdmin||this.exportBusy)return;
  const year=Number(this.exportYear??this.config.active_year);
  const available=new Set([Number(this.config.active_year),...(this.inventoryYears||[]).map(Number)]);
  if(!available.has(year))throw Error('Izvēlētais inventarizācijas gads nav pieejams');
  this.exportBusy=true;
  const button=root.querySelector('[data-action="export-inventory"]');
  const oldMarkup=button?.innerHTML;
  if(button){button.disabled=true;button.textContent='Ielādē ierakstus…';}
  try{
   const all=[];
   let afterFeed=null,afterKey=null,asOf=null;
   // Fixed-snapshot keyset pagination of GROUPS, never individual entry rows.
   while(true){
    const page=await this.api.adminInventoryExportPage(year,afterFeed,afterKey,asOf,500);
    if(!Array.isArray(page))throw Error('Nederīga eksporta servera atbilde');
    if(page.length===0)break;
    if(!asOf){asOf=page[0].snapshot_at;if(!asOf)throw Error('Trūkst eksporta atskaites laika');}
    const last=page.at(-1);
    if(last?.sort_feed==null||!last.group_key||
       (afterFeed===String(last.sort_feed)&&afterKey===last.group_key)||
       page.some(r=>r.snapshot_at!==asOf))throw Error('Eksporta lapošanas secība nav derīga');
    all.push(...page);afterFeed=String(last.sort_feed);afterKey=last.group_key;
    if(all.length>1048573)throw Error('Pārsniegts Excel rindas limits; sazinies ar administratoru');
    if(button)button.textContent=`Sagatavo eksportu (${all.length} ieraksti)…`;
    if(page.length<500)break;
   }
   if(button)button.textContent='Veido XLSX failu…';
   const blob=await makeInventoryXlsx(all,year);
   offerInventoryDownload(blob,year);
   this.toast(`Eksportētas ${all.length} grupētas preču pozīcijas (${year}).`);
  }finally{
   this.exportBusy=false;
   if(button&&button.isConnected){button.disabled=false;button.innerHTML=oldMarkup;}
  }
 }
 anomalyRulesView(){
  if(!this.isAdmin)return '';
  const config=this.anomalyRulesConfig,enabled=this.anomalyRulesOptimistic||config?.enabled;
  if(this.anomalyRulesError)return `<section class="card panel admin-anomaly-settings"><div class="panel-title"><h2>Datu integritātes pārbaudes noteikumi</h2></div><div class="notice error">${esc(this.anomalyRulesError)}</div><p class="tip">Nepieciešama datubāzes migrācija 028.</p></section>`;
  if(!enabled)return '';
  return `<section class="card panel admin-anomaly-settings"><div class="panel-title"><h2>Datu integritātes pārbaudes noteikumi</h2></div><p class="tip">Kopīgi visas platformas iestatījumi: jebkurš administrators var mainīt noteikumus visiem lietotājiem. Katrs slēdzis ieslēdz vai izslēdz konkrētā brīdinājuma meklēšanu statistikā. Izmaiņas stājas spēkā nākamajā datu pārbaudē, saglabājas automātiski un tiek reģistrētas auditā. Jau ievadītie dati netiek mainīti. Obligātās datubāzes pārbaudes (piekļuves tiesības, derīgs gads un pozitīvas cenas/darījumu daudzumi) drošības dēļ nevar izslēgt.</p><div class="anomaly-rules-list">${ANOMALY_RULES.map(([key,title,description,example])=>`<label class="anomaly-rule-row"><span class="anomaly-rule-description"><strong>${esc(title)} <span class="anomaly-rule-id">${esc(key)}</span></strong><span>${esc(description)}</span><small>Piemērs: ${esc(example)}</small></span><span class="anomaly-rule-control"><input type="checkbox" role="switch" data-anomaly-rule="${key}" ${enabled[key]?'checked':''} aria-label="${esc(title)}"><span class="anomaly-switch-track" aria-hidden="true"></span></span></label>`).join('')}</div><p class="tip anomaly-save-feedback" id="anomaly-rules-save-status" role="status">${this.anomalyRulesSaving?'Saglabā noteikumus…':'Izmaiņas saglabājas uzreiz pēc slēdža nospiešanas.'}</p></section>`;
 }
 async persistAnomalyRules(){
  if(this.anomalyRulesSaving||!this.anomalyRulesConfig||!this.isAdmin)return;
  this.anomalyRulesSaving=true;
  try{
   while(this.anomalyRulesDesired){
    const desired=this.anomalyRulesDesired;this.anomalyRulesDesired=null;
    const status=root.querySelector('#anomaly-rules-save-status');if(status)status.textContent='Saglabā noteikumus…';
    try{
     const updated=await this.api.saveAnomalyRules(desired,this.anomalyRulesConfig.revision);
     this.anomalyRulesConfig=updated;
     if(this.anomalyConfig)this.anomalyConfig.revision=updated.revision;
    }catch(error){
     this.anomalyRulesDesired=null;this.anomalyRulesOptimistic=null;
     const refreshed=await this.api.adminAnomalyRules().catch(()=>null);
     if(refreshed){this.anomalyRulesConfig=refreshed;if(this.anomalyConfig)this.anomalyConfig.revision=refreshed.revision;}
     for(const input of root.querySelectorAll('[data-anomaly-rule]'))input.checked=!!this.anomalyRulesConfig?.enabled?.[input.dataset.anomalyRule];
     this.toast('Noteikumus neizdevās saglabāt: '+(error?.message||'savienojuma kļūda'),'error');break;
    }
   }
  }finally{
   this.anomalyRulesSaving=false;this.anomalyRulesOptimistic=null;
   const status=root.querySelector('#anomaly-rules-save-status');if(status)status.textContent='Izmaiņas ir saglabātas.';
  }
 }
 anomalySettingsView(){
  if(!this.isAdmin)return '';
  const heading='<div class="panel-title"><h2>Datu anom\u0101liju sliek\u0161\u0146i</h2></div>';
  const explain='<p class="tip">\u0160ie ir kop\u012bgi visas platformas iestat\u012bjumi. Jebkur\u0161 administrators var main\u012bt sliek\u0161\u0146us visiem lietot\u0101jiem. Izmai\u0146as ietekm\u0113 Statistikas anom\u0101liju apr\u0113\u0137inus visiem gadiem un kas\u0113m. V\u0113sturiskie ieraksti un iepriek\u0161 apstiprin\u0101tie atradumi netiek main\u012bti. Datu ievades oblig\u0101tie noteikumi paliek nemain\u012bgi.</p>';
  if(this.anomalyConfigError)return `<section class="card panel admin-anomaly-settings">${heading}<div class="notice error" role="alert">${esc(this.anomalyConfigError)}</div><p class="tip">P\u0101rbaudi Supabase migr\u0101ciju 024. Citi administr\u0101cijas iestat\u012bjumi paliek pieejami.</p></section>`;
  const values=this.anomalyConfig?.values;
  if(!values)return `<section class="card panel admin-anomaly-settings">${heading}<p class="tip">Anom\u0101liju sliek\u0161\u0146i nav iel\u0101d\u0113ti.</p></section>`;
  const sections=[...new Set(ANOMALY_THRESHOLD_FIELDS.map(f=>f.group))].map(group=>{
   const controls=ANOMALY_THRESHOLD_FIELDS.filter(f=>f.group===group).map(f=>`<div class="form-field anomaly-setting"><label for="anomaly-${f.key}"><span class="anomaly-rule-id">${esc(f.rule)}</span> ${esc(f.label)}</label><div class="anomaly-setting-input"><input class="field" id="anomaly-${f.key}" data-anomaly-threshold="${f.key}" aria-label="${esc(f.label)}" type="number" inputmode="decimal" step="${f.step}" min="${f.min}" max="${f.max}" value="${eattr(values[f.key])}" required><span class="anomaly-setting-unit">${esc(f.unit)}</span></div></div>`).join('');
   return `<div class="anomaly-setting-section"><h3>${esc(group)}</h3><div class="anomaly-settings-grid">${controls}</div></div>`;
  }).join('');
  return `<section class="card panel admin-anomaly-settings">${heading}${explain}${sections}<div class="anomaly-settings-actions"><button class="btn primary" type="button" data-action="save-anomaly-thresholds">Saglab\u0101t sliek\u0161\u0146us</button><span class="tip">Izmai\u0146as re\u0123istr\u0113 administr\u0101cijas audit\u0101.</span></div></section>`;
 }
 async saveAnomalySettings(){
  if(!this.isAdmin||!this.anomalyConfig||this.busy)return;
  const values={};
  for(const f of ANOMALY_THRESHOLD_FIELDS){
   const input=root.querySelector('#anomaly-'+f.key);
   if(!input)throw Error('Nav pieejams sliek\u0161\u0146a lauks: '+f.label);
   const raw=String(input.value||'').trim().replace(',','.');
   const expression=f.decimals===0?/^\d+$/:/^\d+(?:\.\d{1,2})?$/;
   const value=Number(raw);
   if(!expression.test(raw)||!Number.isFinite(value)||value<f.min||value>f.max||!input.checkValidity()){
    input.focus();throw Error('Neder\u012bga v\u0113rt\u012bba: '+f.label);
   }
   values[f.key]=value;
  }
  this.setBusy(true);
  const submit=root.querySelector('[data-action="save-anomaly-thresholds"]');if(submit)submit.disabled=true;
  try{
   this.anomalyConfig=await this.api.saveAnomalyThresholds(values,this.anomalyConfig.revision);if(this.anomalyRulesConfig)this.anomalyRulesConfig.revision=this.anomalyConfig.revision;
   await this.loadSection();
   this.toast('Anom\u0101liju sliek\u0161\u0146i saglab\u0101ti.');
  }finally{this.setBusy(false);if(submit&&submit.isConnected)submit.disabled=false;}
 }
 adminView(){
  if(!this.isAdmin)return '<div class="notice error">Tikai administratoram.</div>';
  return `<div class="layout-stack admin-layout"><section class="card panel admin-year-panel"><div class="panel-title"><h2>Inventarizācijas gads</h2></div><div class="key-value"><span>Aktīvais gads</span><strong>${this.config.active_year}</strong></div><div class="key-value"><span>Statuss</span><strong>${this.config.year_closed?'Noslēgts':'Atvērts'}</strong></div><div class="form-field admin-view-year"><label for="view-year-select">Skata gads (tikai administratoram)</label><select class="field" id="view-year-select">${options([...new Set([this.config.active_year,...(this.inventoryYears||[])])].sort((a,b)=>b-a),this.year)}</select><small class="tip">Attiecas tikai uz Preču sarakstu un Statistiku. Datu ievade un Katalogs vienmēr strādā aktīvajā gadā.</small></div><div class="admin-buttons">${!this.config.year_closed?`<button class="btn danger" data-action="close-year">Noslēgt šī gada inventarizāciju</button>`:''}<button class="btn secondary" data-action="new-year-wizard">Konfigurēt jaunu inventarizāciju</button></div></section><section class="card panel"><div class="panel-title"><h2>Lietotāju administrēšana</h2><button class="btn primary" data-action="new-user">${icon('plus')} Pievienot lietotāju</button></div><div class="user-toolbar"><div class="form-field"><label for="user-status-filter">Kontu statuss</label><select class="field" id="user-status-filter">${options([{value:'all',label:'Visi'},{value:'active',label:'Aktīvie'},{value:'inactive',label:'Deaktivizētie'}],this.userStatusFilter)}</select></div><div class="users-count" id="users-count">Rādīti ${this.filteredUsers().length} no ${this.users.length} lietotājiem</div></div><div class="table-wrap users-desktop-table"><table class="data-table"><thead><tr><th>Lietotājs</th><th>E-pasts</th><th>Loma</th><th>Statuss</th><th>Ieraksti (${this.year})</th><th>Darbības</th></tr></thead><tbody id="users-table-body">${this.userTableRows()}</tbody></table></div><div class="mobile-rows users-mobile" id="users-mobile-list">${this.userMobileCards()}</div><p class="tip">Deaktivizēšana bloķē piekļuvi aplikācijas datiem, bet saglabā visas lietotāja darbības un inventarizācijas vēsturi. Kontu vēlāk var aktivizēt. Izmaiņas tiek auditētas.</p></section><section class="card panel admin-export-panel"><div class="panel-title"><h2>Inventarizācijas ierakstu eksports</h2></div><p class="tip">Viena rinda katrai preču saraksta grupai (kods, nosaukums, PZ, PL, mērvienība, kase). Summas atbilst spēkā esošajām ievadēm. Datubāzes ID ir grupas pārstāvja faktiskā ieraksta ID, nevis izdomāts grupas ID. Excel kopsummas reaģē uz filtriem.</p><div class="field-row admin-export-controls"><div class="form-field"><label for="admin-export-year">Eksportējamais gads</label><select class="field" id="admin-export-year">${options([...new Set([Number(this.config.active_year),...(this.inventoryYears||[]).map(Number)])].sort((a,b)=>b-a),this.exportYear??Number(this.config.active_year))}</select></div><button class="btn secondary" type="button" data-action="export-inventory">${icon('download',17)} Lejupielādēt ierakstus (XLSX)</button></div></section><div class="admin-compact-panels"><section class="card panel admin-units-panel"><div class="panel-title"><h2>Mērvienības</h2></div><div class="unit-admin-list">${Object.entries(unitLabels).map(([value,label])=>`<div class="unit-admin-row">${units.includes(value)?`<button class="btn small secondary" data-action="deactivate-unit" data-unit="${eattr(value)}">Deaktivizēt</button>`:'<span class="tag">Neaktīva</span>'}<span class="unit-admin-name">${esc(value)} (${esc(label)})</span></div>`).join('')}</div><div class="field-row"><input id="new-unit-name" class="field" maxlength="32" placeholder="Jauna mērvienība" aria-label="Jauna mērvienība" ${autocompleteOff}><input id="new-unit-short" class="field" maxlength="20" placeholder="Saīsinājums" aria-label="Mērvienības saīsinājums" ${autocompleteOff}><button class="btn secondary" data-action="add-unit">Pievienot</button></div></section><section class="card panel admin-vat-panel"><div class="panel-title"><h2>Importa PVN likme</h2></div><p class="tip">Likmi piemēro tikai importētajai PL cenai turpmākajos importos. PZ cena netiek mainīta.</p><div class="field-row"><input class="field" type="number" id="import-vat-rate" inputmode="decimal" min="0" max="100" step="0.01" value="${eattr(this.importVatRate)}" aria-label="PVN likme procentos"><span>%</span><button class="btn secondary" data-action="save-import-vat">Saglabāt likmi</button></div></section></div>${this.anomalyRulesView()}${this.anomalySettingsView()}<footer class="app-version" aria-label="Aplikācijas versija">Versija <span class="mono">v${esc(APP_VERSION)}</span> </footer></div>`;
 }

  renderModal(){const h=root.querySelector('#overlay-host');if(!h)return;if(!this.modal){h.innerHTML='';return}const m=this.modal;
 let body='',title='',sub='';
 if(m.type==='entry'){
  const x=m.data||{};const edit=!!m.edit;title=edit?'Labot inventarizācijas ierakstu':'Jauna preces ievade';sub=edit?`Iepriekšējā versija #${x.revision||1} tiks saglabāta vēsturē.`:`${this.year}. gada inventarizācija`;
  body=`<div class="form-grid">${fields('f-code','Preces kods (var būt tukšs)',x.code||'')}${fields('f-barcode','Svītrkods (ja pieejams)',x.barcode||'')}<div class="form-field full"><label for="f-name">Nosaukums *</label><input class="field" id="f-name" value="${eattr(x.name||'')}" ${autocompleteOff} maxlength="200" placeholder="Ievadiet vai meklējiet preci"><div id="suggestions" class="suggestions hidden"></div></div>${fields('f-qty','Daudzums *',x.quantity??'1.00','text','inputmode="decimal"')}${fieldSelect('f-unit','Mērvienība',unitChoices,x.unit||'gabali')}${fields('f-pz','Pavadzīmes cena, € *',inputPz(x.invoice_price),'text','inputmode="decimal"')}${fields('f-pl','Plaukta cena, € *',inputMoney(x.shelf_price),'text','inputmode="decimal"')}${fieldSelect('f-cash','Kase',cashOptions,x.cash||cashOptions[0])}<div class="form-field"><label>Svītrkoda nolasīšana</label><button class="btn secondary" type="button" data-action="scan">${icon('scan')} Atvērt kameru</button></div><div class="form-field full"><label for="f-note">Komentārs</label><textarea class="field" id="f-note" ${autocompleteOff} maxlength="255">${esc(x.note||'')}</textarea></div></div><div id="entry-warning" class="inline-msg"></div><div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn primary" data-action="save-entry" ${this.busy?'disabled':''}>${icon('check')} ${edit?'Saglabāt labojumu':'Saglabāt ierakstu'}</button></div>`;
 } else if(m.type==='details'){
  title=m.group.name;sub=`${m.group.code||'Bez koda'} · ${m.group.cash} · ${this.year}. gads`;
  body=`<div class="key-value"><span class="k">Pavadzīmes cena</span><span class="v">${money(m.group.invoice_price)}</span></div><div class="key-value"><span class="k">Plaukta cena</span><span class="v">${money(m.group.shelf_price)}</span></div><div class="key-value"><span class="k">Kopējais daudzums</span><span class="v">${formatQty(m.group.quantity)} ${esc(unitLabel(m.group.unit))}</span></div><h3 style="margin:20px 0 10px">Atsevišķie ievades ieraksti (${m.items.length})</h3><div class="mini-list">${m.items.map((r,i)=>`<div class="mini-line"><div><div class="title">${esc(m.group.code||'—')} · ${esc(m.group.name)} · ${formatQty(r.quantity)} ${esc(unitLabel(r.unit))}</div><div class="mini-entry-finance">PZ ${money(r.invoice_price??m.group.invoice_price)} · PL ${money(r.shelf_price??m.group.shelf_price)} · PZ summa ${money(r.invoice_total)} · PL summa ${money(r.shelf_total)}</div><small>${esc(r.author_name||'Nav norādīts')} · ${esc(dateLV(r.recorded_at))} · ${r.legacy_id?'ID '+esc(r.legacy_id):'Versija '+esc(r.revision)} ${r.note?' · '+esc(r.note):''}</small></div>${true?`<div class="field-row">${this.current?`<button class="btn small secondary" data-action="edit-entry" data-i="${i}">${icon('edit',15)} Labot</button><button class="btn small danger" data-action="void-entry" data-i="${i}" title="Anulēt">${icon('trash',15)}</button>`:''}${this.isAdmin?`<button class="btn small secondary" data-action="history-entry" data-i="${i}" title="Vēsture">${icon('clock',15)}</button>`:''}</div>`:''}</div>`).join('')}</div>${this.isAdmin?`<div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`:''}`;
 } else if(m.type==='catalogue'){
  const x=m.data||{};title=m.edit?'Labot kataloga preci':m.readonly?'Kataloga ieraksts':'Jauna kataloga prece';sub=m.edit?'Labojumi saglabā vēsturisko versiju.':'Preces cenas tiek uzskaitītas atsevišķi.';
  const disabled=m.readonly?'disabled':'';
  if(m.readonly){
   sub=x.code?`Preces kods: ${x.code}`:'Kataloga prece';
   body=`<div class="catalogue-readonly-summary"><div class="key-value"><span class="k">Nosaukums</span><span class="v">${esc(x.name||'—')}</span></div><div class="key-value"><span class="k">Mērvienība</span><span class="v">${esc(unitLabel(x.unit)||'—')}</span></div><div class="key-value"><span class="k">Pavadzīmes cena</span><span class="v">${money(x.invoice_price)}</span></div><div class="key-value"><span class="k">Plaukta cena</span><span class="v">${x.shelf_price==null?'—':money(x.shelf_price)}</span></div></div><div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`;
  }else body=`<div class="form-grid">${fields('c-code','Preces kods (neobligāts)',x.code||'','text',disabled)}${fields('c-barcode','Svītrkods',x.barcode||'','text',disabled)}<div class="form-field full"><label for="c-name">Preces nosaukums *</label><input class="field" id="c-name" ${autocompleteOff} value="${eattr(x.name||'')}" ${disabled}></div>${fields('c-pz','Pavadzīmes cena, € *',inputPz(x.invoice_price),'text',`${disabled} inputmode="decimal"`)}${fields('c-pl','Plaukta cena, € (ja zināma)',inputMoney(x.shelf_price),'text',`${disabled} inputmode="decimal"`)}<div class="form-field"><label for="c-unit">Mērvienība</label><select class="field" id="c-unit" ${disabled}>${options([{value:'',label:'Nav norādīta'},...unitChoices],x.unit||'')}</select></div></div>${m.readonly?`<div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`:`<div class="modal-actions">${m.edit?`<button class="btn secondary" data-action="history-cat">${icon('clock',15)} Vēsture</button><button class="btn danger" data-action="hide-cat">${icon('trash',15)} Izņemt no kataloga</button>`:''}<button class="btn secondary" data-action="close">Atcelt</button><button class="btn primary" data-action="save-cat">${icon('check')} Saglabāt</button></div>`}`;
}else if(m.type==='history'){
   title=m.heading||'Izmaiņu vēsture';sub='Izmaiņu secība, jaunākā augšā.';
   body=`<div class="detail-history">${this.historyMarkup(m.items)}</div><div class="modal-actions"><button class="btn secondary" data-action="close">${this.modalStack.length?'Atpakaļ':'Aizvērt'}</button></div>`;
 }else if(m.type==='barcode-options'){
   title='Precizēt svītrkodu';sub='Šim svītrkodam ir vairākas cenu versijas. Izvēlies pareizo — nevienu neizvēlamies automātiski.';
   body=`<div class="entry-results">${(m.items||[]).map((r,i)=>`<button type="button" class="lookup-row" data-action="pick-scan-variant" data-i="${i}"><strong>${esc(r.name)}</strong><span>${esc(r.code||'Bez koda')} · ${money(r.invoice_price)} / ${money(r.shelf_price)}</span></button>`).join('')}</div><div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`;
 }else if(m.type==='scan'){
   title='Nolasīt svītrkodu';sub='Novietojiet preces svītrkodu kameras rāmī.';
   body=`<div class="barcode-view" id="barcode-view"><span>Sagatavojam kameru...</span><video id="scan-video" autoplay muted playsinline></video><div class="barcode-target"></div><button type="button" class="camera-torch-btn" data-action="toggle-torch" data-scanner="local" aria-pressed="false" aria-label="Ieslēgt kameras apgaismojumu" disabled>☀ Gaisma nav pieejama</button></div><div class="camera-tune-controls" data-camera-controls="local"><label class="camera-tune-zoom" hidden>Tālummaiņa <input type="range" data-camera-zoom="local" min="1" max="4" step="0.1" value="1"><output data-camera-zoom-value="local">1×</output></label><label class="camera-tune-focus" hidden>Fokuss (tuvāk) <input type="range" data-camera-focus="local" min="0" max="1" step="0.1" value="0"><output data-camera-focus-value="local">Auto</output></label></div><p class="camera-scanner-help">Neliels svītrkods? Attālini telefonu, lai kamera nofokusētu. Ja pieejams, regulē tālummaiņu vai fokusu.</p><div class="scan-manual"><label for="scan-manual">Svītrkods</label><div class="inline-lookup"><input class="field" id="scan-manual" ${autocompleteOff}><button class="btn secondary" type="button" data-action="scan-manual-search">Meklēt</button></div></div><div class="modal-actions"><button class="btn secondary" data-action="scan-stop">Atcelt</button></div>`;
 }else if(m.type==='catalogue-price-choice'){
   title='Kataloga cenas atjaunināšana';sub='Inventarizācijas ieraksts tiks saglabāts abos gadījumos.';
   body=`<p class="confirm-text">${esc(m.message)}</p><div class="modal-actions"><button type="button" class="btn secondary" data-action="catalogue-price-keep">Atstāt esošo kataloga ierakstu</button><button type="button" class="btn primary" data-action="catalogue-price-update">Atjaunināt katalogu</button></div>`;
 }else if(m.type==='confirm-password'){
   title=m.title||'Apstipriniet ar paroli';sub='Inventariz\u0101cijas gada p\u0101rvald\u012bba';
   body=`<p class="confirm-text">${esc(m.message||'Apstiprin\u0101t darb\u012bbu?')}</p><div class="form-field"><label for="year-confirm-password">Administratora parole *</label><input type="password" class="field" id="year-confirm-password" autocomplete="current-password" required></div><div class="modal-actions"><button type="button" class="btn secondary" data-action="close">Atcelt</button><button type="button" class="btn danger" data-action="confirmed-password">Apstiprin\u0101t</button></div>`;
 }else if(m.type==='confirm'){
   title='Apstiprināt darbību';sub='Darbība tiks reģistrēta audita vēsturē.';
   body=`<p class="confirm-text">${esc(m.message||'Vai apstiprināt?')}</p><div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn danger" data-action="confirmed">Apstiprināt</button></div>`;
}else if(m.type==='user'){
   const x=m.data||{};title=m.edit?'Labot lietotāju':'Izveidot lietotāju';sub='Kontu var mainīt tikai administrators.';
   body=`<div class="form-grid"><div class="form-field full"><label for="u-email">E-pasts *</label><input class="field" id="u-email" type="email" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="254" value="${eattr(x.email_address||'')}" ${m.edit?'disabled':'required'}></div>${fields('u-name','Vārds',x.display_name||'')}${fieldSelect('u-role','Loma',[{value:'staff',label:'Lietotājs'},{value:'admin',label:'Administrators'}],x.role||'staff')}<div class="form-field full"><label for="u-password">${m.edit?'Iestatīt jaunu paroli (neobligāti)':'Sākotnējā parole *'}</label><input class="field" id="u-password" type="text" autocomplete="off" spellcheck="false" minlength="8" maxlength="128" ${m.edit?'':'required'}><small class="muted">Parole redzama tikai ievadīšanas laikā. Pēc saglabāšanas administrators to vairs nevar apskatīt. Vismaz 8 rakstzīmes; Supabase drošības iestatījumi var prasīt vairāk.</small></div>${m.edit?`<div class="form-field full user-active-control"><label class="user-active-label" for="u-active"><input type="checkbox" id="u-active" ${x.active?'checked':''}><span>Lietotājs ir aktīvs</span></label></div>`:''}</div><div class="modal-actions"><button class="btn secondary" type="button" data-action="close">Atcelt</button><button class="btn primary" type="submit">Saglabāt</button></div>`;
 }else if(m.type==='self-password'){
  title='Mainīt savu paroli';sub='Tikai administrators var iestatīt jaunu paroli.';
  body=`<div class="form-field"><label for="self-new-password">Jaunā parole</label><input class="field" id="self-new-password" type="text" autocomplete="off" minlength="8" maxlength="128" spellcheck="false" required></div><div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn primary" data-action="save-self-password">Iestatīt paroli</button></div>`;
 }else if(m.type==='quick-entry-success'){
  title='Prece pievienota';sub='Ieraksts veiksmīgi saglabāts inventarizācijā.';
  body=this.isPhone()?`<div class="entry-save-confirm" role="status"><div class="entry-save-check" aria-hidden="true">${icon('check',62)}</div><strong>Prece pievienota</strong><div class="entry-save-name">${esc(m.name||'')}</div><dl><dt>Pavadzīmes cena</dt><dd>${money(m.invoice_price)}</dd><dt>Plaukta cena</dt><dd>${m.shelf_price==null?'—':money(m.shelf_price)}</dd><dt>Daudzums</dt><dd>${formatQty(m.quantity||'1.00')} ${esc(unitLabel(m.unit||'gabali'))}</dd><dt>Kase</dt><dd>${esc(cashLabel(m.cash||''))}</dd></dl><button class="btn primary continue-large" type="button" data-action="continue-entry">Turpināt</button></div>`:`<div class="success-note"><div class="notice info"><div><strong>${esc(m.name||'Ieraksts saglabāts')}</strong><div>${formatQty(m.quantity||'1.00')} ${esc(unitLabel(m.unit||'gabali'))} · ${esc(cashLabel(m.cash||''))}</div></div></div></div><div class="modal-actions"><button class="btn secondary" type="button" data-action="continue-entry">Turpināt</button><button class="btn primary" type="button" data-action="view-saved-entry">Apskatīt ierakstu</button></div>`;
 }else if(m.type==='import-complete'){
  title='Imports pabeigts';sub='Katalogā ievietotās un atjauninātās pozīcijas';
  const res=m.result||{},count=Array.isArray(res.imported_rows)?res.imported_rows.length:0;
  body=`<div class="import-complete"><p>Pievienotas: <strong>${esc(res.added||0)}</strong> · Atjauninātas: <strong>${esc(res.updated||0)}</strong> · Izlaistas: <strong>${esc(res.skipped||0)}</strong></p><p>Faktiski saglabātas ${count} pozīcijas. Eksporta failā norādītas plauktu cenas pēc PVN aprēķina.</p><div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button><button class="btn primary" data-action="xlsx-download-actual" ${count?'':'disabled'}>Lejupielādēt faktiskos importētos datus (XLSX)</button></div></div>`;
 }else if(m.type==='xlsx'||m.type==='year-wizard'){
  const isYear=m.type==='year-wizard';title=isYear?'Jauna inventarizācijas gada konfigurēšana':'Pavadzīmes XLS/XLSX imports';
  sub=isYear?`Nākamā gada katalogs: iepriekšējā gada pozīcijas un pavadzīmes dati.`:'Pilns pavadzīmes fails ar kolonnu atpazīšanu un obligātu pārbaudi.';
  const inspection=this.xlsxInspection,summary=this.xlsxPreview?.import||this.xlsxPreview,issues=this.xlsxParseProblems||[];
  const conflicts=this.xlsxConflictRows||[];
  const reviewed=conflicts.map(r=>{const resolved=this.xlsxResolutions[Number(r.row)]||{};return `<div class="import-conflict-review"><div class="import-conflict-main"><strong>${esc(r.row)}. rinda</strong> · ${esc(r.code||'—')} · ${esc(r.name||'')} · PZ ${money(r.invoice_price)}</div><div class="import-conflict-previous">${esc(r.reason||'Parametru nesakritība')}</div><label>Risinājums<select class="field" data-xlsx-resolution="${r.row}"><option value="" ${!resolved.resolution?'selected':''}>Izvēlies</option><option value="skip" ${resolved.resolution==='skip'?'selected':''}>Izlaist šo rindu</option>${r.can_update?`<option value="update" ${resolved.resolution==='update'?'selected':''}>Apstiprināt esošās preces atjaunināšanu</option>`:''}${r.can_add?`<option value="add" ${resolved.resolution==='add'?'selected':''}>Pievienot ar kopīgu svītrkodu</option>`:''}</select></label></div>`}).join('');
  const sheet=inspection?.sheets?.[inspection.sheetIndex];
  const header=sheet?.rows?.find(r=>r.row===Number(inspection.headerRow));
  const availableColumns=header?Object.entries(header.cells).map(([n,c])=>({value:Number(n),label:`${Number(n)+1}. kolonna — ${c.text||'(tukša)'}`})):[];
  const mapFields=inspection?INVOICE_FIELDS.map(f=>`<div class="form-field xlsx-map-row"><label>${esc(f.title)}</label><select class="field" data-xlsx-map="${f.key}">${options([{value:'',label:'Nav kolonnas / izvēlies'},...availableColumns],inspection.mapping[f.key]??'')}</select></div>`).join(''):'';
  const changeDetails=(this.xlsxPreview?.import?.details||this.xlsxPreview?.details||[]).filter(d=>d.status==='updated');
  const changeSummary=changeDetails.map(d=>`<li><strong>${esc(d.row)}. rinda: ${esc(d.name||d.code||'Prece')}</strong>${Array.isArray(d.changes)&&d.changes.length?`<ul>${d.changes.map(c=>`<li>${esc(c.field)}: ${esc(c.before??'nav norādīts')} → ${esc(c.after??'nav norādīts')}</li>`).join('')}</ul>`:'<span> Papildinātas esošās preces vērtības</span>'}</li>`).join('');
  const conflictSummary=(summary?.conflicts||[]).map(d=>`<li><strong>${esc(d.row)}. rinda: ${esc(d.name||d.code||'Prece')}</strong> — ${esc(d.reason||'Nesakritība')}</li>`).join('');
  const displayImportPrice=(v,key)=>{const n=Number(String(v??'').replace(',','.'));return String(v??'').trim()&&Number.isFinite(n)?n.toFixed(key==='shelf_price'?4:2):v??''};
  const previewList=issues.length?`<div class="notice error"><strong>${issues.length} rindas jāpārbauda, jālabo vai jāignorē pirms importa</strong></div><div class="xlsx-invalid-list">${issues.map(problem=>`<div class="xlsx-invalid-row"><div class="xlsx-review-line"><strong>${esc(problem.row)}. rinda</strong> · ${esc(problem.issues.join('; '))}<label class="xlsx-ignore-option"><input type="checkbox" data-xlsx-ignore="${problem.row}"> Ignorēt šo rindu</label></div><div class="xlsx-fix-grid">${INVOICE_FIELDS.map(f=>`<label>${esc(f.title)}<input data-xlsx-edit="${problem.row}:${f.key}" ${['invoice_price','shelf_price'].includes(f.key)?'class="field xlsx-price-input"':'class="field"'} value="${eattr(['invoice_price','shelf_price'].includes(f.key)?displayImportPrice((this.xlsxEdits[problem.row]||{})[f.key]??problem.values[f.key],f.key):((this.xlsxEdits[problem.row]||{})[f.key]??problem.values[f.key]??''))}" ${autocompleteOff}></label>`).join('')}</div></div>`).join('')}</div>`:'';
  const reviewable=this.xlsxRows||[];
  const ignoreList=reviewable.length?`<details class="xlsx-source-review"><summary>Importējamās rindas (${reviewable.length}) — izvēlēties, kuras ignorēt</summary><div class="xlsx-source-list">${reviewable.map(r=>`<label class="xlsx-source-row"><input type="checkbox" data-xlsx-ignore="${Number(r.source_row)}" aria-label="Ignorēt ${Number(r.source_row)}. rindu"><span class="mono">${Number(r.source_row)}.</span><span class="mono">${esc(r.code||'—')}</span><span class="xlsx-source-name">${esc(r.name)}</span><span class="mono">PZ ${money(r.invoice_price)}</span><span>Ignorēt</span></label>`).join('')}</div></details>`:'';
  // Ignored source rows must remain reversible after validation and after a
  // previous successful preview: never make 'ignore' a one-way action.
  const ignoredList=this.xlsxIgnoredRows.size?`<details class="xlsx-source-review xlsx-ignored-review" open><summary>Ignorētās rindas (${this.xlsxIgnoredRows.size}) — var atjaunot</summary><div class="xlsx-source-list">${[...this.xlsxIgnoredRows].sort((a,b)=>a-b).map(row=>{
   const raw=sheet?.rows?.find(r=>Number(r.row)===row);
   const code=inspection?.mapping?.code==null?'':raw?.cells?.[inspection.mapping.code]?.text||'';
   const name=inspection?.mapping?.name==null?'':raw?.cells?.[inspection.mapping.name]?.text||'';
   return `<label class="xlsx-source-row"><input type="checkbox" data-xlsx-ignore="${row}" aria-label="Atjaunot ${row}. rindu" checked><span class="mono">${row}.</span><span class="mono">${esc(code||'—')}</span><span class="xlsx-source-name">${esc(name||'Tukša vai nekorekta rinda')}</span><span>Izlaista</span><span>Atjaunot</span></label>`;
  }).join('')}</div></details>`:'';

  body=`<div class="layout-stack"><p>Izvēlies pilnu pavadzīmes XLS vai XLSX failu. Atpazīsim galvenes pirmajās 30 rindās; ja vajag, norādi darblapu, galvenes rindu un kolonnu atbilstību pats. <strong>PZ cenai PVN netiek pievienots; uzglabājam līdz 4 zīmēm aiz komata, pārmērīgu Excel aprēķina precizitāti noapaļojam tikai pirms importa.</strong> Tikai PL cenai piemēros ${esc(this.importVatRate)}% PVN, noapaļojot līdz 0,01 €.</p>
    <div class="table-wrap always-visible"><table class="data-table sample-table"><thead><tr><th>KODS</th><th>PREČU NOSAUKUMS</th><th>MĒRV.</th><th>CENA</th><th>SVĪTRKODS</th><th>PLAUKTA CENA</th></tr></thead><tbody><tr><td>1-45</td><td>Sēklas</td><td>gab.</td><td>2,1234</td><td>4770012345679</td><td>3,50</td></tr></tbody></table></div>
    <a class="btn secondary template-link" href="./assets/Kataloga_importa_paraugs.xlsx" download>Lejupielādēt XLSX paraugu</a>
    <div class="form-field"><label for="xlsx-file">Pavadzīmes fails (XLS/XLSX, līdz 12 MB)</label><input class="field" id="xlsx-file" type="file" accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>
    ${inspection?`<div class="invoice-mapping"><div class="notice info">Atlasīts: <strong>${esc(this.xlsxFileName)}</strong> · ${inspection.sheets.length} darblapas</div><div class="form-grid"><div class="form-field"><label>Darblapa</label><select class="field" id="xlsx-sheet">${options(inspection.sheets.map((sh,i)=>({value:i,label:sh.title})),inspection.sheetIndex)}</select></div><div class="form-field"><label>Galvenes rinda</label><input class="field" type="number" min="1" max="5000" id="xlsx-header-row" value="${esc(inspection.headerRow)}"></div>${mapFields}</div></div>`:''}
    ${previewList}
    ${ignoreList}
    ${ignoredList}
    ${this.xlsxIgnoredRows.size?`<div class="notice info">Manuāli ignorētas ${this.xlsxIgnoredRows.size} Excel avota rindas. Tās netiks nosūtītas datubāzei. Pēc izvēles vēlreiz nospied “Pārbaudīt failu”.</div>`:''}
    ${summary?`<div class="import-result" role="status"><strong>Importa priekšskatījums</strong><div>Jauni kataloga ieraksti: <strong>${esc(summary.added||0)}</strong></div><div>Papildināti esošie ieraksti: <strong>${esc(summary.updated||0)}</strong></div><div>Izlaižami ieraksti (identiski esošajiem): <strong>${esc(summary.skipped||0)}</strong></div><div>Konflikti: <strong>${esc(summary.conflict_count||0)}</strong></div>${changeDetails.length?`<div class="import-change-summary"><strong>Kuri ieraksti un kā tiks papildināti</strong><ul>${changeSummary}</ul></div>`:''}${conflictSummary?`<div class="import-conflict-summary"><strong>Konfliktu saraksts</strong><ul>${conflictSummary}</ul></div>`:''}${summary.vat_rate!=null?`<div>PL cenas PVN: ${esc(summary.vat_rate)}%</div>`:''}</div>`:''}
    ${reviewed}
    <p class="tip">Obligāti ir tikai nosaukums un PZ cena. Nezināmas mērvienības, svītrkodus un PL cenas neizdomājam. Identiskās rindas tiek izlaistas. PL cenas jaunākās pavadzīmes importā iegūst prioritāti pār agrākajām cenām; vecās versijas tiek saglabātas. Ja pazīstams svītrkods ir citai precei, nepieciešams manuāls apstiprinājums. Rindas ar kļūdām netiek importētas, kamēr tās nav izlabotas vai manuāli ignorētas. Pilnīgi tukšas Excel rindas tiek izlaistas automātiski; jebkuru nolasītu preces rindu var ignorēt ar izvēles rūtiņu.</p>
    ${isYear?`<div class="notice warn-strong">${this.config.year_closed?'Pašreizējais gads ir noslēgts.':'Nākamo gadu var atvērt tikai pēc pašreizējā gada noslēgšanas.'}</div>`:''}
    <div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn ${summary&&!this.xlsxNeedsRecheck&&!issues.length&&!Number(summary.conflict_count||0)?'xlsx-check-ok':'xlsx-check-needed'}" data-action="xlsx-preview" ${inspection?'':'disabled'}>${summary&&!this.xlsxNeedsRecheck&&!issues.length&&!Number(summary.conflict_count||0)?`${icon('check',16)} Faila pārbaude veiksmīga`:'Pārbaudīt failu'}</button><button class="btn primary" data-action="xlsx-commit" ${!summary||this.xlsxNeedsRecheck||issues.length||Number(summary.conflict_count||0)>0||(isYear&&!this.config.year_closed)?'disabled':''}>${isYear?'Atvērt nākamo gadu':'Apstiprināt importu'}</button></div></div>`;
 }

  h.innerHTML=`<div class="modal-backdrop"><section class="modal ${['details','xlsx','year-wizard'].includes(m.type)?'wide':''}" role="dialog" aria-modal="true" aria-label="${eattr(title)}">${m.type==='quick-entry-success'&&this.isPhone()?'':`<header class="modal-header"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div><button class="icon-btn" data-action="close" aria-label="Aizvērt">${icon('close')}</button></header>`}${m.type==='user'?`<form id="user-form" autocomplete="off" novalidate>${body}</form>`:body}</section></div>`;
 if(m.type==='scan')this.startScan();
 if(m.type==='entry'&&!m.edit&&!m.fromScan)root.querySelector('#f-name')?.focus();
 }
 showModal(m){this.modal=m;this.renderModal()}
 closeModal(){this.stopScan();const previous=this.modal;this.modal=this.modalStack.pop()||null;this.renderModal();if(previous?.type==='catalogue-price-choice'&&previous.resolve)previous.resolve(false)}
 toast(text,type=''){const host=root.querySelector('#toast-host')||document.body;const b=document.createElement('div');b.className='toast '+type;b.textContent=text;host.appendChild(b);setTimeout(()=>b.remove(),4900)}
 setBusy(b){this.busy=b;root.querySelectorAll('[data-action="save-entry"],[data-action="save-cat"],[data-action="confirmed-password"],#user-form button[type=submit],#quick-entry-form button[type=submit]').forEach(x=>x.disabled=b)}
 async click(e){const btn=e.target.closest('[data-action]');if(!btn)return;const action=btn.dataset.action;try{
   if(action==='nav'){if(this.busy)return;await this.navigateSection(btn.dataset.id)}
   else if(action==='logout'){const pair=this.desktopPairId;this.desktopPairId=null;if(pair)await this.api.remoteScannerCancel(pair).catch(()=>{});this.stopRemoteScanner();await this.api.logout();this.me=null;this.login()}
   else if(action==='clear-search'){this.search='';this.offset=0;this.expandedRow=-1;this.expandedDetails=[];await this.loadSection();}
   else if(action==='diagnostic-open'){
    const f=this.anomalyActionEntry(btn);if(f)await this.openInventoryContext({entryId:f.entry_id,year:Number(f.year||this.year),code:f.code,name:f.name,invoice_price:f.invoice_price,shelf_price:f.shelf_price,cash:f.cash,unit:f.unit});
   }
   else if(action==='anomaly-edit'){const f=this.anomalyActionEntry(btn);if(f&&Number(f.year||this.year)===Number(this.year)&&this.current)this.showModal({type:'entry',edit:true,fromScan:true,fromAnomaly:true,data:f})}
   else if(action==='anomaly-void'){const f=this.anomalyActionEntry(btn);if(f&&Number(f.year||this.year)===Number(this.year)&&this.current)this.showModal({type:'confirm',message:`Anulēt ierakstu ${f.code||''} · ${f.name||''} (${formatQty(f.quantity)} ${unitLabel(f.unit)})? Ieraksts paliks audita vēsturē.`,callback:()=>this.voidEntry(f,f)})}
   else if(action==='anomaly-accept'){const idx=Number(btn.dataset.i),f=this.diagnostics?.findings?.[idx];if(f&&!this.anomalyIsDone(f))await this.acceptVisibleAnomalies([idx]);}
   else if(action==='anomaly-accept-selected'){const all=this.diagnostics?.findings||[];const indexes=all.map((f,i)=>!this.anomalyIsDone(f)&&this.anomalySelections.has(f.entry_id+'|'+f.rule_code)?i:-1).filter(i=>i>=0);if(indexes.length)await this.acceptVisibleAnomalies(indexes);}
   else if(action==='add-unit'){if(!this.isAdmin)return;const unit=root.querySelector('#new-unit-name')?.value.trim()||'',short=root.querySelector('#new-unit-short')?.value.trim()||'';if(!unit||!short)throw Error('Norādi mērvienības nosaukumu un saīsinājumu');await this.api.adminUnitChange('add',unit,short);await this.loadAccountingSettings();await this.loadSection();this.toast('Mērvienība pievienota');}
   else if(action==='deactivate-unit'){if(!this.isAdmin)return;const unit=btn.dataset.unit;if(!window.confirm('Deaktivizēt mērvienību '+unit+'? Esošie ieraksti saglabāsies.'))return;await this.api.adminUnitChange('deactivate',unit);await this.loadAccountingSettings();await this.loadSection();this.toast('Mērvienība deaktivizēta');}
   else if(action==='export-inventory'){await this.exportInventoryData()}
   else if(action==='download-backup'){await this.downloadBackup()}
   else if(action==='save-anomaly-thresholds'){await this.saveAnomalySettings()}
   else if(action==='save-import-vat'){if(!this.isAdmin)return;const rate=Number(root.querySelector('#import-vat-rate')?.value);if(!Number.isFinite(rate)||rate<0||rate>100||!/^\d+(\.\d{1,2})?$/.test(String(root.querySelector('#import-vat-rate')?.value)))throw Error('Ievadi PVN likmi 0–100%, līdz divām zīmēm aiz komata');await this.api.setImportVatRate(rate);this.importVatRate=rate;await this.loadSection();this.toast('PVN likme saglabāta nākotnes importiem');}
   else if(action==='refresh'){if(this.section==='entry')this.readQuickDraft();this.pageCountKey='';await this.loadSection();this.toast('Dati atjaunoti')}
   else if(action==='new-entry'){await this.navigateSection('entry')}
   else if(action==='toggle-remote-scanner'){await this.toggleDesktopPair()}
   else if(action==='remote-start-camera'){await this.startRemoteScanner()}
   else if(action==='toggle-torch'){await this.toggleTorch(btn.dataset.scanner)}
   else if(action==='remote-send-manual'){const value=root.querySelector('#remote-manual-barcode')?.value||'';await this.remoteSendCode(value)}
   else if(action==='details'){const i=Number(btn.dataset.i);if(this.expandedRow===i){this.expandedRow=-1;this.expandedDetails=[];}else{const g=this.inventory[i];if(!g)return;this.expandedDetails=await this.api.inventoryDetails(g,this.year,this.inventoryUser);this.expandedRow=i;this.inlineHistory={};}this.displaySection()}
   else if(action==='new-cat'){if(!this.isAdmin)return;this.showModal({type:'catalogue',edit:false,data:{shelf_price:null}})}
   else if(action==='edit-cat'||action==='see-cat'){const d=this.catalogue[Number(btn.dataset.i)];if(d)this.showModal({type:'catalogue',edit:action==='edit-cat',readonly:action==='see-cat',data:d})}
   else if(['page-first','page-next','page-prev','page-last'].includes(action)){const size=this.section==='inventory'?this.invPageSize:this.catPageSize;this.offset=action==='page-first'?0:action==='page-last'?Math.max(0,Math.ceil(this.pageCount/size)-1)*size:Math.max(0,this.offset+(action==='page-next'?size:-size));this.expandedRow=-1;this.expandedDetails=[];await this.loadSection()}
   else if(action==='close'){this.closeModal()}
   else if(action==='continue-entry'){this.closeModal()}
   else if(action==='view-saved-entry'){const target=this.lastSavedEntry;this.closeModal();if(target)await this.openInventoryContext(target)}
   else if(action==='mark-inventory-seen'){
    if(this.section!=='inventory'||this.inventoryViewSnapshot===null||this.inventoryUnreadCount<=0)return;
    const seen=await this.api.inventoryMarkSeen(Number(this.year),this.inventoryViewSnapshot);
    this.inventorySeenCursor=Math.max(this.inventorySeenCursor,Number(seen||0));
    // Re-read has_unread from the database: it is group-level aggregation and
    // cannot be recomputed safely from the group's latest feed ID alone.
    await this.loadSection();
    this.toast('Apskates atzīme saglabāta. Jaunākie ieraksti paliek neapskatīti.');
   }
   else if(action==='open-recent-entry'){const g=this.entryRecentRows[Number(btn.dataset.i)];if(g)await this.openInventoryContext({entryId:g.entry_id,year:Number(this.config.active_year),code:g.code,name:g.name,invoice_price:g.invoice_price,shelf_price:g.shelf_price,cash:g.cash,unit:g.unit})}
   else if(action==='history-entry'){const d=this.modal?.items?.[Number(btn.dataset.i)];if(d&&this.isAdmin){const rows=await this.api.adminHistory(d.entry_id);this.showModal({type:'history',heading:'Inventarizācijas ieraksta vēsture',items:rows})}}
   else if(action==='history-cat'){const d=this.modal?.data;if(d&&this.isAdmin){const rows=await this.api.adminCatalogueHistory(d.item_id);this.modalStack.push(this.modal);this.showModal({type:'history',heading:'Kataloga izmaiņu vēsture',items:rows})}}
   else if(action==='edit-entry'){const d=this.modal?.items?.[Number(btn.dataset.i)],g=this.modal?.group;if(!d||!g)return;this.showModal({type:'entry',edit:true,data:{...g,...d,quantity:d.quantity,barcode:d.barcode||''}})}
   else if(action==='void-entry'){const d=this.modal?.items?.[Number(btn.dataset.i)],g=this.modal?.group;if(!d||!g)return;this.showModal({type:'confirm',message:`Anulēt ierakstu ${d.legacy_id||d.entry_id} (${g.name}; ${formatQty(d.quantity)} ${d.unit})? Ieraksts netiks fiziski dzēsts.`,callback:()=>this.voidEntry(d,g)})}
   else if(action==='catalogue-price-keep'||action==='catalogue-price-update'){const resolver=this.modal?.resolve;this.closeModal();if(resolver)resolver(action==='catalogue-price-update')}
   else if(action==='confirmed'){const fn=this.modal?.callback;this.closeModal();if(fn)await fn()}
   else if(action==='confirmed-password'){
     if(this.busy)return;
     const fn=this.modal?.callback,pw=root.querySelector('#year-confirm-password')?.value||'';
     if(!pw)throw Error('Ievadiet administratora paroli');
     this.setBusy(true);
     try{const confirmation=this.modal;if(fn)await fn(pw);if(this.modal===confirmation)this.closeModal();}catch(error){const field=root.querySelector('#year-confirm-password');if(field)field.value='';throw error;}finally{this.setBusy(false)}
   }
   else if(action==='save-entry'){await this.saveEntry()}
   else if(action==='save-quick'){await this.saveQuickEntry()}
   else if(action==='save-cat'){await this.saveCatalogue()}
   else if(action==='hide-cat'){const d=this.modal.data;this.showModal({type:'confirm',message:`Izņemt no kataloga: ${d.name}? Vēsturiskie dati paliks nemainīgi.`,callback:()=>this.saveCatalogue('hide',d)})}
   else if(action==='scan-entry'){this.readQuickDraft();this.scanSource='entry';this.showModal({type:'scan'})}
   else if(action==='scan'){this.scanSource='edit';this.scanReturn={...this.modal.data,_scan_edit:!!this.modal.edit,...Object.fromEntries([['code','f-code'],['name','f-name'],['quantity','f-qty'],['unit','f-unit'],['invoice_price','f-pz'],['shelf_price','f-pl'],['cash','f-cash'],['note','f-note'],['barcode','f-barcode']].map(([key,id])=>[key,root.querySelector('#'+id)?.value||'']))};this.showModal({type:'scan',returnTo:'entry'})}
   else if(action==='scan-stop'){this.stopScan();if(this.scanSource==='entry'){this.closeModal()}else{this.showModal({type:'entry',edit:!!this.scanReturn?._scan_edit,data:this.scanReturn||{}});this.scanReturn=null}}
   else if(action==='scan-manual-search'){const barcode=root.querySelector('#scan-manual')?.value.trim();if(!barcode)throw Error('Ievadiet svītrkodu');await this.handleScannedBarcode(barcode)}
   else if(action==='clear-entry-field'){const f=root.querySelector('#'+btn.dataset.field);if(f){f.value='';f.dispatchEvent(new Event('input',{bubbles:true,detail:{clearing:true}}));}}
   else if(action==='dismiss-empty-catalogue'){this.dismissEmptyCatalogue()}
   else if(action==='dismiss-entry-catalogue'){this.entrySearchEnabled=false;this.entryCatalogueOpen=false;this.entrySeq++;this.entrySearchState='idle';this.updateEntryResults()}
   else if(action==='open-entry-catalogue'){this.entrySearchEnabled=true;this.entryNoMatchAwaitNext=false;this.handleEntrySearchChange({clearing:true});root.querySelector('#e-code')?.focus()}
   else if(action==='entry-load-more'){await this.loadMoreEntryResults()}
   else if(action==='pick-entry-catalogue'){const item=this.entryResults[Number(btn.dataset.i)];if(item)this.pickEntryProduct(item)}
   else if(action==='pick-scan-variant'){const item=this.modal?.items?.[Number(btn.dataset.i)];if(item){this.closeModal();this.pickEntryProduct(item)}}
   else if(action==='select-entry-cash'){if(cashOptions.includes(btn.dataset.cash)){this.entryDraft.cash=btn.dataset.cash;this.entryRequestId=null;root.querySelectorAll('.cash-choice').forEach(b=>{const chosen=b.dataset.cash===btn.dataset.cash;b.classList.toggle('is-selected',chosen);b.setAttribute('aria-pressed',chosen?'true':'false')});try{localStorage.setItem('entry_last_cash_'+this.me.id,btn.dataset.cash)}catch{}}}
   else if(action==='qty-plus'||action==='qty-minus'){this.readQuickDraft();const original=dec2(this.entryDraft.quantity||'0');const next=original+(action==='qty-plus'?100n:-100n);this.fillQuickDraft({quantity:fromDec2(next<0n?0n:next)})}
   else if(action==='clear-entry'){this.resetBarcodeFallback();this.fillQuickDraft({code:'',name:'',barcode:'',quantity:'1.00',unit:'gabali',invoice_price:'',shelf_price:'',note:''});this.entryQuery='';this.entryResults=[];this.entryCatalogueOpen=false;this.entrySearchEnabled=true;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entryUnitManual=false;this.entrySeq++;this.updateEntryResults();this.entryRequestId=null}
   else if(action==='close-year'){this.showModal({type:'confirm-password',title:'Noslēgt inventarizācijas gadu',message:`Noslēgt ${this.config.active_year}. gada inventarizāciju? Pēc noslēgšanas ievade būs bloķēta. Apstipriniet ar administratora paroli.`,callback:async(password)=>{await this.api.adminCloseYear(Number(this.config.active_year),password);this.config=await this.api.config();await this.loadSection();this.toast('Gads noslēgts')}})}
   else if(action==='new-year-wizard'){this.xlsxRows=[];this.xlsxInspection=null;this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxPreview=null;this.xlsxFileName='';this.importedSourceName='';this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;this.showModal({type:'year-wizard'})}
   else if(action==='xlsx-import'){this.xlsxRows=[];this.xlsxInspection=null;this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxPreview=null;this.xlsxFileName='';this.importedSourceName='';this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;this.showModal({type:'xlsx'})}
   else if(action==='xlsx-preview'){btn.classList.remove('file-ready-pulse');await this.previewXlsx()}
   else if(action==='xlsx-commit'){await this.commitXlsx()}
   else if(action==='xlsx-download-actual'){if(!this.importedXlsxBlob)throw Error('Eksporta fails nav pieejams');offerImportedDownload(this.importedXlsxBlob,this.importedSourceName)}
   else if(action==='self-password'){this.showModal({type:'self-password'})}
   else if(action==='save-self-password'){await this.saveSelfPassword()}
   else if(action==='new-user'){this.showModal({type:'user',edit:false,data:{role:'staff'}})}
   else if(action==='edit-inline-entry'){const d=this.expandedDetails[Number(btn.dataset.i)],g=this.inventory[this.expandedRow];if(d&&g&&this.current)this.showModal({type:'entry',edit:true,data:{...g,...d}})}
   else if(action==='void-inline-entry'){const d=this.expandedDetails[Number(btn.dataset.i)],g=this.inventory[this.expandedRow];if(d&&g&&this.current)this.showModal({type:'confirm',message:`Anulēt ${g.name}, ${formatQty(d.quantity)} ${d.unit}? Ieraksts paliks audita vēsturē.`,callback:()=>this.voidEntry(d,g)})}
   else if(action==='history-inline-entry'){const d=this.expandedDetails[Number(btn.dataset.i)];if(d&&this.isAdmin){if(this.inlineHistory[d.entry_id])delete this.inlineHistory[d.entry_id];else this.inlineHistory[d.entry_id]=await this.api.adminHistory(d.entry_id);this.displaySection()}}
   else if(action==='edit-user'){const d=this.users[Number(btn.dataset.i)];if(d)this.showModal({type:'user',edit:true,data:d})}
   else if(action==='toggle-user'){const d=this.users[Number(btn.dataset.i)];if(!d||d.id===this.me?.id||this.busy)return;const active=!d.active;this.showModal({type:'confirm',message:`${active?'Atkārtoti aktivizēt':'Deaktivizēt'} lietotāju ${d.display_name||d.email_address}? ${active?'Lietotājs atkal varēs pieslēgties un izmantot aplikāciju.':'Piekļuve aplikācijas datiem tiks bloķēta, bet vēsturiskie ieraksti tiks saglabāti.'}`,callback:async()=>{this.setBusy(true);try{await this.api.adminUsers('PATCH',{id:d.id,display_name:d.display_name||'',role:d.role,active});await this.loadSection();this.toast(active?'Lietotājs aktivizēts':'Lietotājs deaktivizēts');}finally{this.setBusy(false)}}})}

  }catch(err){this.toast(err.message||'Darbība neizdevās','error');this.setBusy(false)}
 }
 async voidEntry(d,g){if(!this.current)return;const payload={p_request_id:crypto.randomUUID(),p_action:'void',p_year:this.year,p_entry_id:d.entry_id,p_expected_event:d.event_id,p_code:g.code,p_name:g.name,p_quantity:d.quantity,p_unit:d.unit,p_invoice_price:g.invoice_price,p_shelf_price:g.shelf_price,p_cash:g.cash,p_note:d.note||'',p_barcode:d.barcode||null};const result=await this.api.inventorySubmit(payload);this.pageCountKey='';await this.loadSection();this.toast('Ieraksts anulēts (audita vēsture saglabāta)')}
 async saveEntry(){if(this.busy||!this.current)return;const g=id=>root.querySelector('#'+id)?.value.trim()??'';const m=this.modal;if(m.type!=='entry')return;
  if(!g('f-name'))throw Error('Norādiet preces nosaukumu');if(!g('f-qty')||!g('f-pz')||!g('f-pl'))throw Error('Daudzums un abas cenas ir obligātas');
  const qty=safeNum(g('f-qty')),pz=safeNum(g('f-pz')),pl=safeNum(g('f-pl'));dec2(qty);dec4(pz);dec2(pl);
  if(dec2(qty)<=0n||dec4(pz)<=0n||dec2(pl)<=0n)throw Error('Daudzumam un abām cenām jābūt lielākām par 0');
  if(Number(pl)<Number(pz)&&!window.confirm('Plaukta cena ir zemāka par pavadzīmes cenu. Vai šis izņēmums ir pareizs?'))return;

  const payload={p_request_id:m.requestId||(m.requestId=crypto.randomUUID()),p_action:m.edit?'replace':'create',p_year:Number(this.year),p_entry_id:m.edit?m.data.entry_id:null,p_expected_event:m.edit?m.data.event_id:null,p_code:g('f-code'),p_name:g('f-name'),p_quantity:qty,p_unit:g('f-unit'),p_invoice_price:pz,p_shelf_price:pl,p_cash:g('f-cash'),p_note:g('f-note'),p_barcode:g('f-barcode')||null};
  this.setBusy(true);try{
   const saved=await this.api.inventorySubmit(payload);
   this.pageCountKey='';this.closeModal();
   if(m.fromAnomaly&&m.edit&&this.section==='stats'){
    try{await this.reconcileAnomalyEdit(payload,saved)}
    catch(error){this.toast('Labojums saglabāts, bet saraksta rindas atjaunināšana neizdevās: '+(error?.message||'kļūda'),'warn')}
    this.toast('Labojums saglabāts; pārbaudes saraksts paliek atvērts.');
   }else{this.search='';this.offset=0;await this.loadSection();this.toast(m.edit?'Labojums saglabāts ar audita vēsturi':'Ieraksts saglabāts')}
  }finally{this.setBusy(false)}
 }
 async saveCatalogue(forceAction=null,data=null){if(this.busy||!this.isAdmin||this.config.year_closed)return;const m=this.modal,d=data||m.data,action=forceAction||(m.edit?'update':'create');const g=id=>root.querySelector('#'+id)?.value.trim()??'';
  if(action!=='hide'&&!g('c-name'))throw Error('Norādiet nosaukumu');if(action==='create'&&!g('c-unit'))throw Error('Izvēlies mērvienību');let pz=action==='hide'?d.invoice_price:safeNum(g('c-pz'));let pl=action==='hide'?d.shelf_price:(g('c-pl')===''?null:safeNum(g('c-pl')));if(action!=='hide'){if(pz==='')throw Error('Norādiet PZ cenu');dec4(pz);if(pl!==null)dec2(pl);
  if(dec4(pz)<=0n||(pl!==null&&dec2(pl)<=0n))throw Error('Cenai jābūt lielākai par 0');}

  const body={p_action:action,p_item_id:action==='create'?null:d.item_id,p_expected_revision:action==='create'?null:d.revision,p_code:action==='hide'?d.code:g('c-code'),p_name:action==='hide'?d.name:g('c-name'),p_invoice_price:pz,p_shelf_price:pl,p_barcode:action==='hide'?d.barcode:g('c-barcode')||null,p_unit:action==='hide'?(d.unit||null):(g('c-unit')||null)};
  this.setBusy(true);try{await this.api.catalogueChange(body);this.pageCountKey='';this.closeModal();await this.loadSection();this.toast(action==='hide'?'Prece izņemta no kataloga':'Kataloga izmaiņas saglabātas')}finally{this.setBusy(false)}
 }
 async saveUser(){if(this.busy)return;const d=this.modal.data,m=this.modal,g=id=>root.querySelector('#'+id)?.value.trim()??'';const password=root.querySelector('#u-password')?.value||'';const email=g('u-email');if(!m.edit){if(!email)throw Error('Ievadiet e-pastu');if(!/^\S+@\S+\.\S+$/.test(email))throw Error('Ievadiet derīgu e-pasta adresi');}if((!m.edit||password)&& (password.length<8||password.length>128))throw Error('Parolei jābūt 8–128 rakstzīmju garai');const payload=m.edit?{id:d.id,display_name:g('u-name'),role:g('u-role'),active:!!root.querySelector('#u-active')?.checked,...(password?{password}:{})}:{email,password,display_name:g('u-name'),role:g('u-role')};this.setBusy(true);try{const res=await this.api.adminUsers(m.edit?'PATCH':'POST',payload);this.closeModal();await this.loadSection();this.toast(res.message||'Saglabāts')}finally{this.setBusy(false)}}
change(e){
  if(e.target.matches('[data-anomaly-rule]')){
   if(!this.isAdmin||!this.anomalyRulesConfig)return;
   const key=e.target.dataset.anomalyRule;
   if(!ANOMALY_RULES.some(r=>r[0]===key))return;
   this.anomalyRulesOptimistic={...(this.anomalyRulesOptimistic||this.anomalyRulesConfig.enabled),[key]:!!e.target.checked};
   this.anomalyRulesDesired={...this.anomalyRulesOptimistic};
   this.persistAnomalyRules().catch(error=>this.toast(error.message,'error'));return;
  }
  if(e.target.matches('[data-xlsx-ignore]')){
   if(!['xlsx','year-wizard'].includes(this.modal?.type))return;
   const row=Number(e.target.dataset.xlsxIgnore);
   if(!Number.isInteger(row)||row<1)return;
   if(e.target.checked)this.xlsxIgnoredRows.add(row);else this.xlsxIgnoredRows.delete(row);
   this.xlsxPreview=null;this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=true;
   try{const parsed=this.parsedXlsx();this.xlsxRows=parsed.rows;this.xlsxParseProblems=parsed.problems;}
   catch(error){this.toast(error.message,'warn');}
   const openReview=root.querySelector('.xlsx-source-review')?.open;
   const type=this.modal.type;this.showModal({type});
   if(openReview)root.querySelector('.xlsx-source-review')?.setAttribute('open','');
   return;
  }
  if(e.target.matches('[data-anomaly-group]')){
   const group=(this.anomalyDisplayedGroups||this.anomalyGroups())[Number(e.target.dataset.anomalyGroup)];if(!group)return;
   for(const i of group.primary){const f=this.diagnostics?.findings?.[i];if(f&&!this.anomalyIsDone(f)&&!this.anomalyIsPending(f)){const key=this.anomalyKey(f);if(e.target.checked)this.anomalySelections.add(key);else this.anomalySelections.delete(key)}}
   this.syncAnomalyReviewControls();return;
  }
  if(e.target.matches('[data-anomaly-select]')){const i=Number(e.target.dataset.anomalySelect),f=this.diagnostics?.findings?.[i];if(!f||this.anomalyIsPending(f))return;const key=f.entry_id+'|'+f.rule_code;if(e.target.checked)this.anomalySelections.add(key);else this.anomalySelections.delete(key);const button=root.querySelector('[data-action="anomaly-accept-selected"]');if(button){button.disabled=!this.anomalySelections.size;button.classList.toggle('is-bulk-ready',!!this.anomalySelections.size);button.innerHTML=`${icon('check',15)} Pārbaudīts (${this.anomalySelections.size})`;}this.syncAnomalyReviewControls();return;}
  if(e.target.id==='anomaly-show-accepted'){this.anomalyShowApproved=e.target.checked;this.anomalySelections.clear();this.loadSection();return;}
  if(e.target.matches('[data-xlsx-resolution]')){const row=Number(e.target.dataset.xlsxResolution);const meta=this.xlsxConflictRows.find(r=>Number(r.row)===row);if(!meta)return;this.xlsxResolutions[row]={...this.xlsxResolutions[row],resolution:e.target.value};this.xlsxNeedsRecheck=true;const submit=root.querySelector('[data-action="xlsx-commit"]');if(submit)submit.disabled=true;return;}
  if(e.target.id==='xlsx-file'){
   const file=e.target.files?.[0];if(!file)return;
   const type=this.modal?.type;this.xlsxPreview=null;this.xlsxRows=[];this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];
   inspectInvoiceXlsx(file).then(inspect=>{if(!['xlsx','year-wizard'].includes(this.modal?.type))return;this.xlsxInspection=inspect;this.xlsxFileName=file.name;this.importedSourceName=file.name;this.xlsxNeedsRecheck=true;this.showModal({type});this.toast('Fails nolasīts. Pārbaudi kolonnu kartējumu.');}).catch(err=>this.toast(err.message,'error'));return;
  }
  if(e.target.id==='xlsx-sheet'){
   if(!this.xlsxInspection)return;const i=Number(e.target.value),sh=this.xlsxInspection.sheets[i];if(!sh)return;
   this.xlsxInspection.sheetIndex=i;this.xlsxIgnoredRows=new Set();this.xlsxEdits={};const candidate=sh.candidates[0]||{row:12,mapping:{}};
   this.xlsxInspection.headerRow=candidate.row;this.xlsxInspection.mapping={...candidate.mapping};this.xlsxPreview=null;this.xlsxNeedsRecheck=true;this.showModal({type:this.modal.type});return;
  }
  if(e.target.id==='xlsx-header-row'){
   if(!this.xlsxInspection)return;const n=Number(e.target.value);if(!Number.isInteger(n)||n<1||n>5000)return;
   this.xlsxInspection.headerRow=n;this.xlsxIgnoredRows=new Set();this.xlsxEdits={};const candidate=this.xlsxInspection.sheets[this.xlsxInspection.sheetIndex].candidates.find(c=>c.row===n);
   this.xlsxInspection.mapping={...(candidate?.mapping||{})};this.xlsxPreview=null;this.xlsxNeedsRecheck=true;this.showModal({type:this.modal.type});return;
  }
  if(e.target.matches('[data-xlsx-map]')){
   if(!this.xlsxInspection)return;const key=e.target.dataset.xlsxMap;
   if(e.target.value==='')delete this.xlsxInspection.mapping[key];else this.xlsxInspection.mapping[key]=Number(e.target.value);
   this.xlsxPreview=null;this.xlsxNeedsRecheck=true;
   const commit=root.querySelector('[data-action="xlsx-commit"]');if(commit)commit.disabled=true;return;
  }

  if(e.target.id==='admin-export-year'&&this.section==='admin'&&this.isAdmin){this.exportYear=Number(e.target.value);return}
  if(e.target.id==='view-year-select'&&this.section==='admin'&&this.isAdmin){this.year=Number(e.target.value);this.inventoryViewSnapshot=null;this.inventoryMarkerYear=null;try{localStorage.setItem('inventory_view_year_'+this.me.id,String(this.year))}catch{}this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.search='';this.loadSection();return}
  if(e.target.id==='entry-recent-count'){const size=Number(e.target.value);if(![5,10,20,50].includes(size))return;this.entryRecentLimit=size;try{localStorage.setItem('entry_recent_limit_'+this.me.id,String(size))}catch{}this.loadEntryRecent();return;}
  if(e.target.id==='entry-recent-enabled'){
   this.readQuickDraft();this.entryRecentEnabled=e.target.checked;
   try{localStorage.setItem('entry_recent_enabled_'+this.me.id,this.entryRecentEnabled?'1':'0')}catch{}
   const panel=root.querySelector('.entry-recent');if(panel)panel.hidden=!this.showEntryRecent;
   if(this.showEntryRecent)this.loadEntryRecent().then(()=>this.pollEntryFeed());
   return;
  }
  if(e.target.id==='entry-search-toggle'){this.readQuickDraft();this.entrySearchEnabled=e.target.checked;this.entrySeq++;this.entryNoMatchAwaitNext=false;if(this.entrySearchEnabled)this.handleEntrySearchChange({clearing:true});else{this.entryCatalogueOpen=false;this.entrySearchState='idle';this.updateEntryResults()}return}
  if(e.target.id==='e-unit'){this.entryUnitManual=true;this.readQuickDraft();this.entryRequestId=null;return}
  if(e.target.id==='page-select'&&['inventory','catalogue'].includes(this.section)){const max=Math.max(1,Math.ceil(this.pageCount/(this.section==='inventory'?this.invPageSize:this.catPageSize))),n=Number(e.target.value);if(!Number.isInteger(n)||n<1||n>max){this.toast('Nederīgs lapas numurs','warn');return;}this.offset=(n-1)*(this.section==='inventory'?this.invPageSize:this.catPageSize);this.expandedRow=-1;this.expandedDetails=[];this.loadSection();return;}
  if(e.target.id==='inventory-sort'){this.inventorySort=e.target.value;this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.loadSection();return}
  if(e.target.id==='inventory-direction'){this.inventoryDirection=e.target.value;this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.loadSection();return}
  if(e.target.id==='catalogue-sort'){this.catalogueSort=e.target.value;this.offset=0;this.loadSection();return}
  if(e.target.id==='catalogue-direction'){this.catalogueDirection=e.target.value;this.offset=0;this.loadSection();return}
  if(e.target.id==='inventory-user'){this.inventoryUser=e.target.value;this.offset=0;this.expandedRow=-1;this.loadSection();return}
  if(e.target.id==='cash-select'){this.cash=e.target.value;this.offset=0;this.expandedRow=-1;this.loadSection();return}
  if(e.target.id==='stats-year'){this.year=Number(e.target.value);this.inventoryViewSnapshot=null;this.inventoryMarkerYear=null;try{localStorage.setItem('inventory_view_year_'+this.me.id,String(this.year))}catch{}this.loadSection();return}
  if(e.target.id==='stats-cash'){this.statsCash=e.target.value;this.loadSection();return}
  if(e.target.id==='user-status-filter'){this.userStatusFilter=e.target.value;this.refreshUserRows();return}
  if(e.target.id==='inventory-page-size'){this.invPageSize=Number(e.target.value);this.offset=0;this.expandedRow=-1;this.loadSection();return}
  if(e.target.id==='catalogue-page-size'){this.catPageSize=Number(e.target.value);this.offset=0;this.loadSection();return}
  if(e.target.id.startsWith('e-')){this.readQuickDraft();this.entryRequestId=null;this.quickPriceWarning();return}
 }
 blur(e){
  if(['e-pz','e-pl','c-pz','c-pl','f-pz','f-pl'].includes(e.target.id)){
   const raw=e.target.value.trim().replace(',','.');
   if(raw&&/^\d+(\.\d{1,2})?$/.test(raw)){e.target.value=inputMoney(raw);if(e.target.id.startsWith('e-'))this.readQuickDraft();}
  }
 }
 input(e){
  if(e.target.matches('[data-camera-zoom],[data-camera-focus]')){
   const scope=e.target.dataset.cameraZoom||e.target.dataset.cameraFocus;
   const type=e.target.matches('[data-camera-zoom]')?'zoom':'focus';
   this.setCameraControl(scope,type,e.target.value).catch(error=>this.toast(error.message,'warn'));return;
  }
  if(e.target.matches('[data-xlsx-edit]')){const [row,key]=e.target.dataset.xlsxEdit.split(':');this.xlsxEdits[row]={...(this.xlsxEdits[row]||{}),[key]:e.target.value};this.xlsxNeedsRecheck=true;const commit=root.querySelector('[data-action="xlsx-commit"]');if(commit)commit.disabled=true;return;}
  if(e.target.matches('[data-xlsx-shelf]')){const row=Number(e.target.dataset.xlsxShelf);const meta=this.xlsxConflictRows.find(r=>Number(r.row)===row);if(!meta)return;this.xlsxResolutions[row]={...this.xlsxResolutions[row],shelf_price:e.target.value.trim(),expected_item_id:meta.existing_item_id,expected_revision:meta.existing_revision};this.xlsxNeedsRecheck=true;const submit=root.querySelector('[data-action="xlsx-commit"]');if(submit)submit.disabled=true;return;}
  if(e.target.id.startsWith('e-')){
   const k={'e-code':'code','e-name':'name','e-barcode':'barcode'}[e.target.id];const previous=k?String(this.entryDraft[k]||''):'';
   this.readQuickDraft();this.entryRequestId=null;
   if(k==='barcode'&&String(this.entryDraft.barcode||'')!==previous)this.resetBarcodeFallback();
   if((k==='code'||k==='name')&&this.entryLinkedCatalogue&&canonical(this.entryDraft[k])!==canonical(this.entryLinkedCatalogue[k]))this.entryLinkedCatalogue=null;
   this.quickPriceWarning();
   if(k)this.handleEntrySearchChange({clearing:!!e.detail?.clearing||String(this.entryDraft[k]||'').length<=previous.length});
   return;
  }
  if(e.target.id==='search-input'){this.search=e.target.value;this.offset=0;this.expandedRow=-1;this.debouncedSearch();return}
  if(this.modal?.type==='entry'&&e.target.id==='f-name'){this.searchSuggestions(e.target.value);this.modal.requestId=null;return}
  if(this.modal?.type==='entry'&&e.target.id.startsWith('f-'))this.modal.requestId=null;
 }
  async searchSuggestions(term){if(!term||term.trim().length<2){root.querySelector('#suggestions')?.classList.add('hidden');return}const q=term.trim();try{const arr=await this.api.catalogueSearch(q,0,8);if(this.modal?.type!=='entry'||root.querySelector('#f-name')?.value!==term)return;this.suggest=arr;const box=root.querySelector('#suggestions');if(!box)return;box.classList.toggle('hidden',!arr.length);box.innerHTML=arr.map((r,i)=>`<button class="suggestion" data-action="choose-suggestion" data-i="${i}"><b>${esc(r.name)}</b><span>${esc(r.code||'Bez koda')} · PZ ${money(r.invoice_price)} · PL ${money(r.shelf_price)}</span></button>`).join('');}catch{}}
 async bindTorchButton(scanner,scope){
  if(!scanner?.stream)return;
  const track=scanner.stream.getVideoTracks()[0];
  let caps={};try{caps=track?.getCapabilities?.()||{}}catch{}
  scanner.torchSupported=track?.readyState==='live'&&caps.torch===true&&typeof track.applyConstraints==='function';
  scanner.torchOn=false;
  const button=root.querySelector(`[data-action="toggle-torch"][data-scanner="${scope}"]`);
  if(button){button.hidden=false;button.disabled=!scanner.torchSupported;button.setAttribute('aria-pressed','false');button.textContent=scanner.torchSupported?'☀ Ieslēgt gaismu':'☀ Gaisma nav pieejama';button.title=scanner.torchSupported?'Ieslēgt kameras gaismu':'Šī kamera vai pārlūks neļauj kontrolēt zibspuldzi';}
  // The browser has no universal camera 'macro mode'. Progressive camera-track
  // capabilities are more reliable than claiming all Android/iOS lenses support it.
  try{if(Array.isArray(caps.focusMode)&&caps.focusMode.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]})}catch{}
  const zoom=root.querySelector(`[data-camera-zoom="${scope}"]`);
  if(zoom&&caps.zoom&&Number.isFinite(caps.zoom.min)&&Number.isFinite(caps.zoom.max)&&caps.zoom.max>caps.zoom.min){
   zoom.parentElement.hidden=false;zoom.min=String(caps.zoom.min);zoom.max=String(caps.zoom.max);zoom.step=String(caps.zoom.step||0.1);
   zoom.value=String(track.getSettings?.().zoom||caps.zoom.min);
   const label=root.querySelector(`[data-camera-zoom-value="${scope}"]`);if(label)label.textContent=Number(zoom.value).toFixed(1)+'×';
  }
  const focus=root.querySelector(`[data-camera-focus="${scope}"]`);
  if(focus&&caps.focusDistance&&Array.isArray(caps.focusMode)&&caps.focusMode.includes('manual')&&caps.focusDistance.max>caps.focusDistance.min){
   focus.parentElement.hidden=false;focus.min=String(caps.focusDistance.min);focus.max=String(caps.focusDistance.max);focus.step=String(caps.focusDistance.step||0.01);
   focus.value=String(track.getSettings?.().focusDistance||caps.focusDistance.min);
   const label=root.querySelector(`[data-camera-focus-value="${scope}"]`);if(label)label.textContent='Manuāli';
  }
 }
 async setCameraControl(scope,type,value){
  const scanner=scope==='remote'?this.remoteScanner:this.scanner,track=scanner?.stream?.getVideoTracks?.()[0];
  if(!scanner?.active||track?.readyState!=='live')return;
  const numeric=Number(value);if(!Number.isFinite(numeric))return;
  try{
   const setting=type==='zoom'?{zoom:numeric}:{focusMode:'manual',focusDistance:numeric};
   await track.applyConstraints({advanced:[setting]});
   const label=root.querySelector(`[data-camera-${type}-value="${scope}"]`);
   if(label)label.textContent=type==='zoom'?numeric.toFixed(1)+'×':'Manuāli';
  }catch{this.toast('Šajā kamerā pielāgošana nav pieejama.','warn')}
 }
 async toggleTorch(scope){
  const scanner=scope==='remote'?this.remoteScanner:this.scanner;
  const track=scanner?.stream?.getVideoTracks?.()[0];
  if(!scanner?.torchSupported||!track||track.readyState!=='live'){
   this.toast('Šī kamera vai pārlūks neatbalsta zibspuldzes ieslēgšanu.','warn');return;
  }
  const next=!scanner.torchOn;
  try{
   await track.applyConstraints({advanced:[{torch:next}]});
   if((scope==='remote'?this.remoteScanner:this.scanner)!==scanner)return;
   scanner.torchOn=next;
   const button=root.querySelector(`[data-action="toggle-torch"][data-scanner="${scope}"]`);
   if(button){button.setAttribute('aria-pressed',String(next));button.textContent=next?'\u2600 Izslēgt gaismu':'\u2600 Ieslēgt gaismu';}
  }catch{this.toast('Kameras gaismu nevar ieslēgt šajā ierīcē.','warn');}
 }
 async startScan(){
  this.stopScan();const view=root.querySelector('#barcode-view');if(!view)return;
  const video=view.querySelector('video');
  if(!navigator.mediaDevices?.getUserMedia||!('BarcodeDetector' in window)){
   view.innerHTML='<div class="scan-unavailable">Kameras automātiskais lasītājs šajā pārlūkā nav pieejams. Ievadiet kodu zemāk.</div>';return;
  }
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
   if(this.modal?.type!=='scan'){stream.getTracks().forEach(t=>t.stop());return}
   this.scanner={stream,active:true};video.srcObject=stream;await video.play();await this.bindTorchButton(this.scanner,'local');
   const detector=new BarcodeDetector({formats:['ean_13','ean_8','code_128','code_39','upc_a','upc_e','itf']});
   const scan=async()=>{if(!this.scanner?.active||this.modal?.type!=='scan')return;
    try{const found=await detector.detect(video);if(found[0]?.rawValue){const code=found[0].rawValue;try{await this.handleScannedBarcode(code)}catch{this.toast('Svītrkoda meklēšana neizdevās','error')}return}}catch{}
    if(this.scanner?.active)this.scannerTimer=setTimeout(scan,180);
   };scan();
  }catch{this.stopScan();if(view.isConnected)view.innerHTML='<div class="scan-unavailable">Kamera nav pieejama. Ievadiet kodu zemāk.</div>'}
 }
 async handleScannedBarcode(barcode){
  this.stopScan();
  if(this.scanSource==='edit'){
   this.showModal({type:'entry',edit:!!this.scanReturn?._scan_edit,fromScan:true,data:{...this.scanReturn,barcode}});
   this.scanReturn=null;
   try{const found=await this.api.catalogueByBarcode(barcode);if(found.length===1)this.applyProduct(found[0]);else if(found.length>1)this.showEditSuggestions(found)}catch{}
  }else{
   this.closeModal();this.fillQuickDraft({barcode});await this.handleBarcodeLookup(barcode);
  }
 }
 async handleBarcodeLookup(barcode){
  const code=String(barcode||'').trim();if(!code)return;
  this.resetBarcodeFallback();this.fillQuickDraft({barcode:code});this.updateEntryResults();
  const matches=await this.api.catalogueByBarcode(code);
  if(String(this.entryDraft.barcode||'').trim()!==code||this.section!=='entry')return;
  if(matches.length===1){this.pickEntryProduct(matches[0]);this.toast('Prece atrasta katalogā')}
  else if(matches.length>1){this.showModal({type:'barcode-options',items:matches});}
  else{
   this.entryBarcodeFallbackCode=code;this.entryBarcodeFallback=true;this.entryLinkedCatalogue=null;
   this.entrySearchSuppressed=false;this.entryForceSearch=false;this.entrySeq++;
   if(this.entrySearchEnabled&&this.entryHasSufficientQuery())await this.lookupEntry();
   else{this.entryCatalogueOpen=this.entrySearchEnabled;this.entrySearchState='idle';this.updateEntryResults()}
   this.toast('Svītrkods nav atrasts. Meklē pēc koda vai nosaukuma — svītrkods netiks lietots kā filtrs.');
  }
 }
 showEditSuggestions(matches){this.suggest=matches;const box=root.querySelector('#suggestions');if(box){box.classList.remove('hidden');box.innerHTML=matches.map((r,i)=>`<button class="suggestion" data-action="choose-suggestion" data-i="${i}"><b>${esc(r.name)}</b><span>PZ ${money(r.invoice_price)} · PL ${money(r.shelf_price)}</span></button>`).join('')}}
 applyProduct(r){
  if(this.modal?.type==='entry'){
   for(const [id,val] of [['f-code',r.code],['f-name',r.name],['f-pz',inputPz(r.invoice_price)],['f-pl',inputMoney(r.shelf_price)],['f-barcode',r.barcode]]){const f=root.querySelector('#'+id);if(f)f.value=val??''}
   root.querySelector('#suggestions')?.classList.add('hidden');
  }else this.pickEntryProduct(r);
 }
 stopScan(){if(this.scannerTimer)clearTimeout(this.scannerTimer);if(this.scanner)this.scanner.active=false;if(this.scanner?.stream)this.scanner.stream.getTracks().forEach(t=>t.stop());this.scanner=null;this.scannerTimer=null}
 async saveQuickEntry(){
  if(this.busy)return;
  if(!this.current)throw Error('Skata gads neatbilst atvērtajam inventarizācijas gadam');
  this.readQuickDraft();const d=this.entryDraft;
  if(!d.name.trim())throw Error('Norādiet nosaukumu');
  if(!d.quantity.trim()||!d.invoice_price.trim()||!d.shelf_price.trim())throw Error('Daudzums un abas cenas ir obligātas');
  const q=String(d.quantity).replace(',','.'),pz=String(d.invoice_price).replace(',','.'),pl=String(d.shelf_price).replace(',','.');
  dec2(q);dec4(pz);dec2(pl);
  if(dec2(q)<=0n||dec4(pz)<=0n||dec2(pl)<=0n)throw Error('Daudzumam, PZ un PL cenai jābūt lielākai par 0');
  if(Number(pl)<Number(pz)&&!window.confirm('Plaukta cena ir zemāka par pavadzīmes cenu. Vai saglabāt šo izņēmumu?'))return;
  // Do not allow a second save while the asynchronous preflight is pending.
  this.setBusy(true);
  try{
  // Single small exact-identity lookup only on save, not on every keystroke.
  // Same code but a different name is deliberately NOT treated as a conflict.
  const catalogueMatches=await this.api.catalogueIdentity(d.code.trim(),d.name.trim(),pz);
  const linked=this.entryLinkedCatalogue;
  if(linked&&(
    !linked.item_id||!Number.isInteger(linked.revision)||linked.revision<1||
    d.barcode.trim()!==linked.barcode||canonical(d.code)!==canonical(linked.code)||
    canonical(d.name)!==canonical(linked.name)||dec4(pz)!==dec4(linked.invoice_price)
  ))throw Error('Izvēlētās kataloga preces identitāte vai svītrkods ir mainījies. Atkārtoti izvēlies preci bez svītrkoda.');
  const candidates=Array.isArray(catalogueMatches)?catalogueMatches:[];
  const candidate=linked?candidates.find(r=>r.item_id===linked.item_id):candidates[0];
  if(linked&&(!candidate||String(candidate.barcode||'').trim()))throw Error('Kataloga preces ieraksts ir mainījies. Pārlādē kataloga rezultātus un izvēlies preci vēlreiz.');
  let priceUpdateConfirmed=false;
  let confirmedCode=d.code.trim(),confirmedName=d.name.trim();
  if(candidate){
   if(candidate.unit&&candidate.unit!==d.unit&&!window.confirm(`Mērvienība (${d.unit}) atšķiras no kataloga (${candidate.unit}). Vai apstiprināt ievadi?`))return;
   // Declining the proposed spelling is NOT declining inventory creation.
   // An inventory entry must preserve the user's own snapshot unless they approve normalisation.
   const useCatalogueSpelling=(candidate.name===d.name.trim()&&candidate.code===d.code.trim()) ||
      window.confirm(`Atrasta kataloga prece ar pielīdzināmu nosaukumu vai kodu: ${candidate.code} · ${candidate.name}. Vai izmantot kataloga rakstību? Atceļot saglabāsim Jūsu ievadīto nosaukumu.`);
   if(useCatalogueSpelling){confirmedCode=candidate.code;confirmedName=candidate.name;}
   if(candidate.shelf_price!=null&&dec2(String(candidate.shelf_price))!==dec2(pl)){
     priceUpdateConfirmed=await new Promise(resolve=>this.showModal({type:'catalogue-price-choice',message:`Kataloga plaukta cena ir ${money(candidate.shelf_price)}, bet ievadītā cena ir ${money(pl)}. Vai atjaunināt kataloga plaukta cenu?`,resolve}));
   }
  }

  const id=this.entryRequestId||(this.entryRequestId=crypto.randomUUID());
  const payload={p_request_id:id,p_action:'create',p_year:Number(this.config.active_year),p_entry_id:null,p_expected_event:null,p_code:confirmedCode,p_name:confirmedName,p_quantity:q,p_unit:d.unit,p_invoice_price:pz,p_shelf_price:pl,p_cash:d.cash,p_note:d.note.trim(),p_barcode:d.barcode.trim()||null,
    p_catalogue_price_confirmed:priceUpdateConfirmed,
    p_expected_catalogue_item_id:priceUpdateConfirmed?candidate.item_id:null,
    p_expected_catalogue_shelf_price:priceUpdateConfirmed?candidate.shelf_price:null,
    p_catalogue_barcode_claimed:!!linked,
    p_expected_barcode_item_id:linked?.item_id||null,
    p_expected_barcode_revision:linked?.revision||null};
   const saved=await this.api.inventorySubmit(payload);this.pageCountKey='';
   this.spotlightPending=true;this.lastSavedEntry={entryId:saved?.entry_id,year:Number(this.config.active_year),code:payload.p_code,name:payload.p_name,invoice_price:payload.p_invoice_price,shelf_price:payload.p_shelf_price,cash:payload.p_cash,unit:payload.p_unit};
   this.entryRequestId=null;
   const cash=d.cash,unit=d.unit,quantity=q,name=d.name.trim();try{localStorage.setItem('entry_last_cash_'+this.me.id,cash)}catch{}
   this.resetBarcodeFallback();this.fillQuickDraft({code:'',name:'',barcode:'',quantity:'1.00',unit,invoice_price:'',shelf_price:'',cash,note:''});
   this.entryQuery='';this.entryResults=[];this.entryCatalogueOpen=false;this.entrySearchEnabled=true;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entryUnitManual=false;this.entrySeq++;this.updateEntryResults();const toggle=root.querySelector('#entry-search-toggle');if(toggle)toggle.checked=true;if(this.showEntryRecent){
     await this.pollEntryFeed();
     if(this.entryRecentError)this.toast('Ieraksts saglabāts, bet jaunāko ierakstu paneli neizdevās atjaunināt.','warn');
    }else this.showModal({type:'quick-entry-success',name,quantity,unit,cash,invoice_price:pz,shelf_price:pl});
  }finally{this.setBusy(false)}
 }

 parsedXlsx(){
  if(!this.xlsxInspection)throw Error('Vispirms izvēlies XLS vai XLSX failu');
  const inspection=this.xlsxInspection;
  return parseInvoiceRows(inspection,{sheetIndex:inspection.sheetIndex,headerRow:inspection.headerRow,
    mapping:inspection.mapping,units,edits:this.xlsxEdits,ignoredRows:this.xlsxIgnoredRows});
 }
 reviewedXlsxRows(){
  const details=this.xlsxPreview?.import?.details||this.xlsxPreview?.details||[];
  return this.xlsxRows.map(r=>{
    const meta=this.xlsxResolutions[Number(r.source_row)]||{},observed=details.find(x=>Number(x.row)===Number(r.source_row));
    return {...r,...(meta.resolution?{resolution:meta.resolution}:{}),
      ...(observed?.existing_item_id?{expected_item_id:observed.existing_item_id,expected_revision:observed.existing_revision}:{}) ,
      ...(this.xlsxPreview?.vat_rate!=null?{expected_vat_rate:this.xlsxPreview.vat_rate}:{}),
      ...(this.xlsxPreview?.import?.vat_rate!=null?{expected_vat_rate:this.xlsxPreview.import.vat_rate}:{})};
  });
 }
 async previewXlsx(){
  const inspection=this.xlsxInspection;
  if(!inspection)throw Error('Vispirms izvēlies XLS vai XLSX failu');
  const parsed=this.parsedXlsx();
  this.xlsxParseProblems=parsed.problems;
  if(parsed.problems.length){this.xlsxPreview=null;this.xlsxRows=parsed.rows;this.showModal({type:this.modal.type});this.toast(`${parsed.problems.length} rindas jāpārbauda un jālabo pirms importa`,'warn');return;}
  if(!parsed.rows.length)throw Error('Nav nevienas importējamas preces');
  this.xlsxRows=parsed.rows;
  const rows=this.reviewedXlsxRows();
  const result=this.modal?.type==='year-wizard'
   ?await this.api.adminPrepareNextYear(Number(this.config.active_year)+1,rows,true)
   :await this.api.adminCatalogueBatch(rows,true);
  this.xlsxPreview=result;
  this.xlsxConflictRows=result.import?.conflicts||result.conflicts||[];
  this.xlsxNeedsRecheck=false;
  const type=this.modal.type;this.showModal({type});
  const c=Number(result.import?.conflict_count??result.conflict_count??0);
  this.toast(c?`${c} neatrisināti konflikti. Izvēlies risinājumu un pārbaudi vēlreiz.`:'Pārbaude pabeigta. Var apstiprināt importu.',c?'warn':'');
 }
 async commitXlsx(){
  if(!this.xlsxRows.length||!this.xlsxPreview)throw Error('Vispirms pārbaudi Excel failu');
  if(this.xlsxNeedsRecheck||this.xlsxParseProblems.length)throw Error('Pēc korekcijām pārbaudi failu vēlreiz');
  const conflicts=Number(this.xlsxPreview.import?.conflict_count??this.xlsxPreview.conflict_count??0);
  if(conflicts)throw Error('Vispirms atrisini konfliktus');
  const isYear=this.modal?.type==='year-wizard';
  if(isYear&&!this.config.year_closed)throw Error('Vispirms noslēdz pašreizējo gadu');
  const rows=this.reviewedXlsxRows();
  this.showModal({type:isYear?'confirm-password':'confirm',title:isYear?'Atvērt nākamo inventarizācijas gadu':undefined,
    message:isYear?`Atvērt ${Number(this.config.active_year)+1}. gadu un importēt ${rows.length} rindas? Apstiprini ar administratora paroli.`:`Importēt ${rows.length} rindas? Pavadzīmes cenas (PZ) saglabāsies bez PVN un bez papildu PVN piemērošanas; plaukta cenām (PL) tiks piemērots ${this.importVatRate}% PVN, noapaļojot līdz centa precizitātei.`,
    callback:async(password)=>{
     this.setBusy(true);
     try{
      const result=isYear?await this.api.adminPrepareNextYear(Number(this.config.active_year)+1,rows,false,password):await this.api.adminCatalogueBatch(rows,false);
      // The server has COMMITTED by the time the RPC returns. Everything below is
      // presentation-only: its failure must not turn an actual import into an
      // apparent unsuccessful submission that invites accidental repetition.
      const out=result.import||result;this.pageCountKey='';
      this.xlsxPreview=null;this.xlsxInspection=null;this.xlsxRows=[];this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;
      const actual=Array.isArray(out.imported_rows)?out.imported_rows:[];
      let postCommitWarning='';this.importedXlsxBlob=null;
      try{if(actual.length)this.importedXlsxBlob=await makeImportedXlsx(actual);}
      catch{postCommitWarning='Imports ir saglabāts, bet rezultātu XLSX failu neizdevās sagatavot.';}
      if(isYear){
       try{this.config=await this.api.config();this.year=Number(this.config.active_year);localStorage.setItem('inventory_view_year_'+this.me.id,String(this.year));}
       catch{postCommitWarning+=' Gads ir atvērts, bet skata statusu neizdevās atjaunot.';}
      }
      try{await this.loadSection();}
      catch{postCommitWarning+=' Datu sarakstu neizdevās pārlādēt; pārbaudi savienojumu.';}
      this.showModal({type:'import-complete',result:out});
      if(postCommitWarning)this.toast(postCommitWarning.trim(),'warn');
     }finally{this.setBusy(false)}
    }});
 }
 async saveSelfPassword(){
  const password=root.querySelector('#self-new-password')?.value||'';
  if(password.length<8||password.length>128)throw Error('Parolei jābūt 8–128 rakstzīmju garai');
  const self=this.users.find(u=>u.id===this.me.id)||{...this.me,active:true};
  this.setBusy(true);
  try{
   await this.api.adminUsers('PATCH',{id:self.id,display_name:self.display_name,role:'admin',active:true,password});
   this.closeModal();this.toast('Parole nomainīta. Turpmāk izmanto jauno paroli.');
  }finally{this.setBusy(false)}
 }

}
const controller=new InventoryApp();
// Delegate suggestions separately to avoid placing product text inside executable markup.
root.addEventListener('click',e=>{const b=e.target.closest('[data-action="choose-suggestion"]');if(!b)return;e.stopImmediatePropagation();const p=controller.suggest[Number(b.dataset.i)];if(p)controller.applyProduct(p)},true);
controller.boot();

// Installable PWA on GitHub Pages; all requests stay online, including Supabase API.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
