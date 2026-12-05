import { fleetRoutes, positionAt } from './fleet-routes.mjs';
import { fleetCondition } from './fleet-condition.mjs';

const root = document.querySelector('#fleet-map');
if (root) mountMap(root);

function mountMap(root) {
  root.innerHTML = `
    <div class="fm-heading"><h2>UK fleet map</h2><p>${fleetRoutes.length} trucks · <span class="fm-latest">Awaiting readings</span></p></div>
    <div class="fm-layout">
      <div class="fm-chart">
        <svg class="fm-surface" viewBox="90 0 480 440" aria-hidden="true">
          <image href="/uk-basemap.svg" x="-120" y="-10" width="910" height="475"></image>
          <g class="fm-graticule"></g><g class="fm-corridors"></g><g class="fm-place-names"></g>
          <polyline class="fm-route-shadow"></polyline><polyline class="fm-route-line"></polyline>
          <g class="fm-markers"></g>
        </svg>
        <div class="fm-north" aria-hidden="true"><b>↑</b>N</div>
        <div class="fm-legend" aria-label="Map legend">
          <span data-condition="green"><i></i>In range</span>
          <span data-condition="yellow"><i></i>Door open</span>
          <span data-condition="red"><i></i>Out of range</span>
          <span data-condition="unknown"><i></i>Awaiting reading</span>
        </div>
      </div>
      <div class="fm-panel">
        <label class="fm-caption" for="fleet-map-select">Selected truck</label>
        <select id="fleet-map-select"></select>
        <div id="fleet-map-route">
          <div class="fm-stop"><span>From</span><strong class="fm-origin"></strong></div>
          <div class="fm-stop"><span>To</span><strong class="fm-destination"></strong></div>
        </div>
        <div class="fm-progress"><div><span>Journey progress</span><output></output></div>
          <progress max="100" aria-label="Selected truck journey progress"></progress></div>
        <button id="fleet-map-zoom" class="fm-route-button" type="button" aria-pressed="false">Zoom to route</button>
        <div id="fleet-map-sensor"><div class="fm-reading-head"><span class="fm-caption">Latest signed reading</span><span class="fm-state" data-condition="unknown">Awaiting reading</span></div><p></p><small></small>
          <figure class="fm-trend" hidden><figcaption></figcaption>
            <svg viewBox="0 0 280 52" preserveAspectRatio="none" aria-hidden="true"></svg>
            <div class="fm-trend-times"><time></time><time></time></div><small class="fm-trend-doors"></small>
          </figure>
        </div>
      </div>
    </div>`;

  const $ = selector => root.querySelector(selector);
  const svg = $('.fm-surface');
  const select = $('#fleet-map-select');
  const zoom = $('#fleet-map-zoom');
  const namespace = 'http://www.w3.org/2000/svg';
  function addShape(parent, name, attrs, label) {
    const node = document.createElementNS(namespace, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (label) node.textContent = label;
    parent.append(node);
    return node;
  }
  // Same equirectangular transform as the bundled Natural Earth basemap.
  const point = (lon, lat) => [332 + (lon + 3.25) * 28, 14 + (59.2 - lat) * 43];
  const meridians = $('.fm-graticule');
  for (let lon = -16; lon < 12; lon += 2) {
    const [x] = point(lon, 0);
    addShape(meridians, 'line', {x1:x,x2:x,y1:-10,y2:465});
  }
  for (let lat = 49; lat <= 60; lat += 2) {
    const [,y] = point(0, lat);
    addShape(meridians, 'line', {x1:-120,x2:790,y1:y,y2:y});
  }

  const placeNames = $('.fm-place-names');
  for (const [name, lon, lat, dx, dy] of [
    ['Inverness', -4.22,57.48,-8,-1], ['Aberdeen', -2.10,57.15,8,1],
    ['Glasgow', -4.25,55.86,-9,-4], ['Edinburgh', -3.19,55.95,8,-7],
    ['Belfast', -5.93,54.60,-8,12], ['Newcastle', -1.61,54.98,8,0],
    ['Manchester', -2.24,53.48,9,5], ['Cardiff', -3.18,51.48,-8,13], ['London', -.13,51.51,8,7]
  ]) {
    const [x, y] = point(lon, lat);
    addShape(placeNames, 'text', {x:x+dx,y:y+dy,'text-anchor':dx<0?'end':'start'}, name);
  }
  const corridors = $('.fm-corridors');
  const markerLayer = $('.fm-markers');
  const symbols = {unknown:'M-2.9,-2.9 h5.8 v5.8 h-5.8 Z', green:'M-3.8,0 a3.8,3.8 0 1 0 7.6,0 a3.8,3.8 0 1 0 -7.6,0', yellow:'M0,-5 L5,0 0,5 -5,0 Z', red:'M0,-5 L5,4 -5,4 Z'};
  const trucks = fleetRoutes.map(route => {
    const path = route.path.map(([lon,lat]) => point(lon,lat).join(',')).join(' ');
    addShape(corridors, 'polyline', {points:path});
    const marker = addShape(markerLayer, 'g', {'data-truck':route.id,'data-condition':'unknown'});
    const title = addShape(marker, 'title', {}, route.id+' · Awaiting reading');
    addShape(marker, 'circle', {class:'fm-hit',r:8});
    addShape(marker, 'circle', {class:'fm-ring',r:6.7});
    const dot = addShape(marker, 'path', {class:'fm-dot',d:symbols.unknown});
    const option = new Option(title.textContent,route.id);
    select.add(option);
    return {route,path,marker,dot,title,option,history:[]};
  });

  let selected = trucks.find(t => t.route.id === 'TRK-072') ?? trucks[0];
  let zoomed = false;
  const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = true;
  let timer;
  let viewScale = 1;
  const byId = new Map(trucks.map(truck => [truck.route.id,truck]));
  let latestAt = 0;
  const progress = $('.fm-progress progress');
  const percent = $('.fm-progress output');
  const origin = $('.fm-origin');
  const destination = $('.fm-destination');
  const sensor = $('#fleet-map-sensor p');
  const state = $('.fm-state');
  const sampleStamp = $('#fleet-map-sensor small');
  const trend = $('.fm-trend');
  const plot = $('.fm-trend svg');
  const caption = $('.fm-trend figcaption');
  const [from, to] = trend.querySelectorAll('time');
  const doors = $('.fm-trend-doors');
  const fmt = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC'});

  function renderSample() {
    const history = selected.history;
    const sample = history.at(-1);
    const condition = fleetCondition(sample);
    state.dataset.condition = condition.level;
    state.textContent = condition.label;
    trend.hidden = history.length < 2;
    if (!sample) {
      sensor.textContent = 'Waiting for this truck’s first sensor reply.';
      sampleStamp.textContent = '';
      return;
    }
    sensor.textContent = sample.temp.toFixed(1) + ' °C · Door ' + sample.door;
    const coords = sample.position;
    const location = coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)
      ? ' · ' + coords.lat.toFixed(3) + '°, ' + coords.lon.toFixed(3) + '°' : '';
    sampleStamp.textContent = fmt.format(new Date(sample.at)) + ' UTC' + location;
    if (trend.hidden) return;

    const first = history[0], start = Date.parse(first.at), end = Date.parse(sample.at);
    const temps = history.map(s => s.temp);
    const low = Math.floor(Math.min(...temps, 6)) - .5, high = Math.ceil(Math.max(...temps, 6)) + .5;
    const y = t => 47 - (t - low) * 42 / (high - low);
    const points = history.map(s => [4 + (Date.parse(s.at) - start) * 272 / (end - start), y(s.temp)]);
    plot.replaceChildren();
    addShape(plot, 'line', {class:'fm-limit',x1:0,x2:280,y1:y(6),y2:y(6)});
    // Leave a break when scans stopped or several refreshes were missed.
    const line = points.map(([x,yy],i) => {
      const move = i === 0 || Date.parse(history[i].at) - Date.parse(history[i-1].at) > 20_000;
      return (move ? 'M' : 'L') + x.toFixed(1) + ' ' + yy.toFixed(1);
    }).join(' ');
    addShape(plot, 'path', {class:'fm-trend-line',d:line});
    for (const [i, [cx,cy]] of points.entries()) {
      addShape(plot, 'circle', {cx,cy,r:history[i].door === 'open' ? 2.8 : 1.8, 'data-condition':fleetCondition(history[i]).level});
    }
    from.dateTime = first.at; from.textContent = fmt.format(start);
    to.dateTime = sample.at; to.textContent = fmt.format(end) + ' UTC';
    caption.textContent = first.temp.toFixed(1) + ' → ' + sample.temp.toFixed(1) + ' °C · ' + history.length + ' readings';
    const open = history.filter(s => s.door === 'open').length;
    doors.textContent = 'Dashed line marks 6 °C. ' + (open ? 'Door open on ' + open + ' of ' + history.length + ' readings.' : 'Door closed at every reading.');
  }
  function draw() {
    const time = Date.now();
    for (const truck of trucks) {
      const pos = positionAt(truck.route, time);
      const [x, y] = point(pos.lon,pos.lat);
      truck.marker.setAttribute('transform', 'translate('+x.toFixed(2)+' '+y.toFixed(2)+') scale('+viewScale+')');
      if (truck === selected) {
        const pct = Math.round(pos.progress * 100);
        if (origin.textContent !== pos.origin) origin.textContent = pos.origin;
        if (destination.textContent !== pos.destination) destination.textContent = pos.destination;
        if (percent.textContent !== pct+'%') {
          percent.textContent = pct+'%';
          progress.value = pct;
        }
      }
    }
  }
  function fitMap() {
    const ratio = svg.clientWidth / svg.clientHeight || 1.4;
    let width = 440*ratio, height = 440, cx = 330, cy = 220;
    if (zoomed) {
      const coords = selected.route.path.map(([lon,lat]) => point(lon,lat));
      const xs = coords.map(p=>p[0]), ys = coords.map(p=>p[1]);
      const left = Math.min(...xs), right = Math.max(...xs);
      const top = Math.min(...ys), bottom = Math.max(...ys);
      cx = (left + right)/2; cy = (top + bottom)/2;
      height = Math.max(137, bottom-top+58, (right-left+96)/ratio);
      width = height*ratio;
    }
    viewScale = height/440;
    svg.setAttribute('viewBox', [cx-width/2, cy-height/2, width, height].join(' '));
    draw();
  }
  function choose(id) {
    const truck = byId.get(id);
    if (!truck) return;
    selected.marker.classList.remove('is-selected');
    selected = truck;
    select.value = id;
    selected.marker.classList.add('is-selected');
    markerLayer.append(selected.marker);
    for (const line of root.querySelectorAll('.fm-route-line,.fm-route-shadow')) line.setAttribute('points',selected.path);
    renderSample();
    fitMap();
  }
  function playback() {
    clearInterval(timer);
    if (visible && !document.hidden) {
      draw();
      timer = setInterval(draw, prefersStill.matches ? 6000 : 150);
    }
  }
  select.addEventListener('change', () => choose(select.value));
  markerLayer.addEventListener('click', e => {
    const mark = e.target.closest('[data-truck]');
    if (mark) choose(mark.dataset.truck);
  });
  zoom.addEventListener('click', () => {
    zoomed = !zoomed;
    zoom.textContent = zoomed ? 'Show full fleet' : 'Zoom to route';
    zoom.setAttribute('aria-pressed',String(zoomed));
    fitMap();
  });
  prefersStill.addEventListener('change', playback);
  document.addEventListener('visibilitychange', playback);
  new ResizeObserver(fitMap).observe(svg);
  new IntersectionObserver(([entry]) => {visible = entry.isIntersecting; playback();}).observe(root);
  window.addEventListener('fleet-readings', e => {
    if (!Array.isArray(e.detail)) return;
    for (const sample of e.detail) {
      const truck = byId.get(sample?.tripId);
      if (!truck) continue;
      const {history,marker,title,dot,option} = truck, at = Date.parse(sample.at);
      const condition = fleetCondition(sample);
      if (!Number.isFinite(at) || condition.level==='unknown') continue;
      if (history.length && at <= Date.parse(history.at(-1).at)) continue;
      history.push(sample);
      while (at - Date.parse(history[0].at) > 600_000) history.shift();
      if (marker.dataset.condition !== condition.level) {
        marker.dataset.condition = condition.level;
        dot.setAttribute('d',symbols[condition.level]);
        title.textContent = option.text = truck.route.id+' · '+condition.label;
      }
      latestAt = Math.max(at,latestAt);
    }
    if (latestAt) $('.fm-latest').textContent = 'Updated '+fmt.format(latestAt)+' UTC';
    renderSample();
  });
  window.addEventListener('fleet-select', e => choose(e.detail));
  choose(selected.route.id);
  playback();
}
