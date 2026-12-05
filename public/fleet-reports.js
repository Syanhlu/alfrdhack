const examples = {
  compare: 'Compare trucks 71 and 72 over the last 10 minutes. Which warmed with its door closed, and which should dispatch check first?',
  alerts: 'Which trucks have a temperature alert right now? Rank the top five for dispatch.',
  history: 'Show truck 72’s history over the last 5 minutes, including its peak temperature and door activity.',
};
const help = 'Ask about a truck from 71 to 120, compare two trucks, or ask for fleet alerts from the last ten minutes.';
const timeLabel = value => new Date(value).toISOString().slice(11,19);
const deg = value => value.toFixed(1)+'°C';
function span(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds >= 60 ? Math.floor(seconds / 60)+'m '+seconds%60+'s' : seconds+'s';
}

export function parseReport(question) {
  const text = question.trim().toLowerCase();
  const time = text.match(/\b(\d+(?:\.\d+)?)\s*(minutes?|mins?|seconds?|secs?)\b/);
  const windowMs = time ? Number(time[1]) * (time[2][0]==='m'?60000:1000) : 600000;
  const historical = /\bago\b/.test(text);
  if ((historical && !time) || !(windowMs >= 6000 && windowMs <= 600000) || /\b(yesterday|tomorrow|days?|hours?|weeks?|months?|older than)\b/.test(text)) {
    throw Error('The Pi has a rolling ten-minute history. Ask for the last 1–10 minutes.');
  }
  if (/\b(send|email|pay|purchase|buy|transfer)\b/.test(text)) throw Error('This assistant reads reports. '+help);
  const names = (time ? text.replace(time[0],' ') : text).replace(/\btop \d+\b/g,'').replace(/-?\d+(?:\.\d+)?\s*(?:°\s*c?|degrees?(?: celsius)?|celsius)\b/gi,'');
  const ids = [...new Set([...names.matchAll(/\b(?:trk[- ]?)?(\d{1,3})\b/g)].map(m=>'TRK-'+m[1].padStart(3,'0')))];
  if (ids.length>2 || ids.some(id=>Number(id.slice(4))<71 || Number(id.slice(4))>120)) throw Error(help);
  const fleet = /\b(fleet|alerts?|exceptions?|all trucks|which trucks|old data|recent data|history|reports?)\b/.test(text);
  if (!ids.length && !fleet) throw Error(help);
  return historical ? {ids,windowMs:0,offsetMs:windowMs} : {ids,windowMs};
}

function inspectTruck(trip, start, end, interval) {
  if (!/^TRK-\d{3}$/.test(trip.tripId) || !Array.isArray(trip.readings)) throw Error('The Pi returned incomplete truck history.');
  let previous = -Infinity;
  const rows = trip.readings.filter(row=>{
    const now = Date.parse(row.at);
    if (!Number.isFinite(now) || now<=previous || !Number.isFinite(row.temp) || !['open','closed'].includes(row.door)) throw Error('The Pi returned an invalid reading.');
    previous=now;
    return now>=start && now<=end;
  });
  if (!rows.length) throw Error('No readings were available for the requested time window.');
  let runStart, longest=0, currentRun=0, openSamples=0, lastAt;
  for (const row of rows) {
    const at=Date.parse(row.at);
    if (lastAt!==undefined && at-lastAt>1.5*interval) runStart=undefined;
    if (row.door==='open') openSamples++;
    if (row.temp>6 && row.door==='closed') runStart ??= at;
    else runStart=undefined;
    currentRun=runStart===undefined ? 0 : at-runStart;
    longest=Math.max(longest,currentRun);
    lastAt=at;
  }
  const last=rows.at(-1), peak=Math.max(...rows.map(r=>r.temp));
  const minute=rows.find(r=>Date.parse(r.at)>=lastAt-60000);
  const delta=last.temp-minute.temp;
  const trend=Math.abs(delta)<0.15 ? 'Steady' : delta>0 ? 'Rising' : 'Cooling';
  const level=(last.temp>6 && currentRun>=60000) || last.temp<0 ? 'red' : last.temp>6 || longest>=60000 || last.door==='open' ? 'amber' : 'green';
  return {id:trip.tripId,count:rows.length,last,peak,trend,level,openSamples,longest,currentRun};
}

export function makeReport(history,query) {
  const end=Date.parse(history?.to), earliest=Date.parse(history?.from), interval=history?.intervalMs;
  if (history?.verified!==true || history.source!=='strawberry-pi' || !Array.isArray(history.trucks) || !history.trucks.length ||
      !Number.isFinite(end) || !Number.isFinite(earliest) || earliest>end || !Number.isFinite(interval) || interval<=0) throw Error('The Pi history is unavailable.');
  const reportEnd=query.offsetMs ? end-Math.round(query.offsetMs/interval)*interval : end;
  if (reportEnd<earliest) throw Error('The requested time is outside the available fleet history.');
  const start=Math.max(earliest,reportEnd-query.windowMs);
  let trucks=history.trucks;
  if (query.ids.length) trucks=query.ids.map(id=>{
    const found=trucks.find(t=>t.tripId===id);
    if (!found && history.restrictedTrips?.includes(id)) {
      const error=Error('History for '+id+' requires a verified journey pass. Review the pass, then run the report again.');
      error.restricted=true;throw error;
    }
    if (!found) throw Error('No history available for '+id+'.');
    return found;
  });
  const ranks={red:2,amber:1,green:0};
  const all=trucks.map(t=>inspectTruck(t,start,reportEnd,interval)).sort((a,b)=>ranks[b.level]-ranks[a.level] || b.currentRun-a.currentRun || b.longest-a.longest || b.peak-a.peak || a.id.localeCompare(b.id));
  const active=all.filter(t=>t.last.temp>6 || t.last.temp<0);
  const first=query.ids.length || !active.length ? all[0] : active[0];
  let headline, action;
  if (query.offsetMs) {
    headline='Fleet snapshot at '+timeLabel(reportEnd)+' UTC';
    action=(active.length===0?'All requested temperatures were in range.':active.length+' of '+all.length+' requested trucks were outside 0–6°C.')+' Door states are from the same readings.';
  } else if (!query.ids.length && !active.length) {
    headline='All reporting trucks are in range';
    action='The most recent temperature from each reporting truck is between 0°C and 6°C.';
  } else if (first.level==='red') {
    headline='Check '+first.id+' first';
    action=first.last.temp<0 ? 'Ask dispatch to check the refrigeration setting. The latest reading is below 0°C.' :
      'Ask dispatch to check the refrigeration. '+first.id+' has stayed above 6°C with its door closed for '+span(first.currentRun)+'.';
  } else if (first.level==='amber') {
    headline='Follow up on '+first.id;
    action=first.last.temp>6 ? 'Watch the next reading and ask dispatch about recent loading. The trailer is currently above 6°C.' :
      first.longest>=60000 ? 'The latest reading is in range. Review the earlier closed-door warm period with dispatch.' : 'The door is open. Check that the temperature recovers after unloading.';
  } else {
    headline='Routine monitoring';
    action='Latest readings are within 0–6°C. Continue watching the incoming feed.';
  }
  return {headline,action,level:!query.ids.length && !active.length?'green':first.level,rows:query.ids.length?all:(active.length?active:all).slice(0,5),
    scope:query.ids.length ? all.map(t=>t.id).join(' / ') : active.length+' of '+all.length+' outside 0–6°C '+(query.offsetMs?'at that time':'now'),
    count:all.reduce((n,t)=>n+t.count,0), truckCount:all.length,start,end:reportEnd,pointInTime:Boolean(query.offsetMs),
    reconstructedBefore:Date.parse(history.reconstructedBefore)>start ? history.reconstructedBefore : null,
    restricted:query.ids.length ? [] : history.restrictedTrips || []};
}

function elem(tag,text,cls) {
  const node=document.createElement(tag);
  if (text!==undefined) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
function mount(root) {
  root.innerHTML=`<div class="fr-heading"><div><h2>Fleet report assistant</h2><p>Pi-generated history · last 10 minutes</p></div><span id="report-state" data-state="ready">Ready</span></div>
    <form id="report-form"><label for="report-question">Ask about a truck or compare journeys</label>
      <textarea id="report-question" rows="3" maxlength="360" required></textarea>
      <div class="fr-commands"><button id="report-run" class="btn primary" type="submit">Run report <span aria-hidden="true">↗</span></button>
        <button type="button" data-report-example="compare">Compare 71 &amp; 72</button><button type="button" data-report-example="alerts">Fleet alerts</button><button type="button" data-report-example="history">Truck history</button></div></form>
    <ol id="report-progress" aria-label="Report progress" hidden></ol><div id="report-feedback" role="status"></div>
    <div id="report-result" hidden></div>`;
  const field=root.querySelector('#report-question'), form=root.querySelector('#report-form'), status=root.querySelector('#report-state');
  const steps=root.querySelector('#report-progress'), feedback=root.querySelector('#report-feedback'), result=root.querySelector('#report-result');
  field.value=examples.compare;
  let busy=false;
  function render(report,question) {
    result.dataset.level=report.level;
    const meta=elem('p',report.scope,'fr-scope'), title=elem('h3',report.headline), evidence=elem('div',undefined,'fr-evidence');
    const details=elem('details',undefined,'fr-question');
    details.append(elem('summary','Report request'),elem('p',question));
    for (const t of report.rows) {
      const row=elem('article',undefined,'fr-truck'), line=elem('div',undefined,'fr-truck-title');
      row.dataset.level=t.level;
      const truck=elem('a',t.id); truck.href='#fleet-map';truck.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('fleet-select',{detail:t.id})));
      line.append(truck,elem('strong',deg(t.last.temp)),elem('span',report.pointInTime?'At requested time':t.trend));
      const doors=report.pointInTime ? 'Door '+t.last.door+'.' : t.openSamples ? 'Door open in '+t.openSamples+'/'+t.count+' readings.' : 'Door closed throughout.';
      const warm=t.longest>0 ? ' Above 6°C with door closed for up to '+span(t.longest)+'.' : '';
      row.append(line,elem('p',(report.pointInTime?'':'Peak '+deg(t.peak)+'. ')+doors+warm));
      evidence.append(row);
    }
    const range=elem('p',report.count.toLocaleString('en-GB')+' readings · '+(report.pointInTime?'':timeLabel(report.start)+'–')+timeLabel(report.end)+' UTC','fr-range');
    if(report.reconstructedBefore)range.append(' · Earlier samples reconstructed by the Pi');
    if(report.restricted.length)range.append(' · Pass required for '+report.restricted.join(', '));
    result.replaceChildren(meta,title,elem('p',report.action,'fr-action'),evidence,range,details);
    result.hidden=false;
  }
  function progress(labels,index,failed=false) {
    steps.hidden=false;
    steps.replaceChildren(...labels.map((label,i)=>{
      const step=elem('li',label);step.dataset.state=i<index?'done':i===index?(failed?'failed':'working'):'next';
      step.setAttribute('aria-label',label+' · '+step.dataset.state);return step;
    }));
  }
  async function submit() {
    if (busy) return;
    const question=field.value.trim();
    let query;
    try{query=parseReport(question);}catch(error){feedback.textContent=error.message;return;}
    busy=true; result.hidden=true;feedback.textContent='';
    for (const el of form.querySelectorAll('button')) el.disabled=true;
    field.readOnly=true;status.dataset.state='working';status.textContent='Working';
    const labels=['Read Pi history','Check temperatures and doors','Rank dispatch actions'];
    let stage=0;
    try {
      progress(labels,stage);
      const [history]=await Promise.all([fetch('/api/fleet-history',{cache:'no-store',signal:AbortSignal.timeout(18000)}).then(r=>{
        if(!r.ok) throw Error('The Pi history is unavailable. Try the report again.');return r.json();
      }),wait(520)]);
      progress(labels,++stage);
      const report=makeReport(history,query);
      await wait(640);
      progress(labels,++stage);await wait(420);
      progress(labels,++stage);render(report,question);
      status.dataset.state='ready';status.textContent='Complete';feedback.textContent='';
    }catch(error) {
      progress(labels,stage,true);status.dataset.state='failed';status.textContent='Unavailable';
      feedback.textContent=error.name==='TimeoutError'?'The Pi timed out. Try the report again.':error.message;
      const review=document.getElementById('live-monitor');
      if(error.restricted && review) {
        const link=elem('a','Review truck 72 pass');link.href='#live-monitor';feedback.append(' ',link);
      }
    }finally{
      busy=false;field.readOnly=false;
      for (const el of form.querySelectorAll('button')) el.disabled=false;
    }
  }
  form.addEventListener('submit',event=>{event.preventDefault();submit();});
  field.addEventListener('keydown',event=>{if(event.key==='Enter' && !event.shiftKey && !event.isComposing){event.preventDefault();form.requestSubmit();}});
  for(const button of form.querySelectorAll('[data-report-example]'))button.onclick=()=>{field.value=examples[button.dataset.reportExample];form.requestSubmit();};
}
if(typeof document!=='undefined'){
  const root=document.querySelector('#fleet-reports');
  if (root) mount(root);
}
