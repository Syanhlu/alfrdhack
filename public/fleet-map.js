import { fleetRoutes, positionAt } from './fleet-routes.mjs';

const root = document.querySelector('#fleet-map');
if (root) mountMap(root);

function mountMap(root) {
  root.innerHTML = `
    <div class="fm-heading"><div><h2>UK fleet map</h2><p>${fleetRoutes.length} trucks · Simulated routes at accelerated speed</p></div>
      <button id="fleet-map-motion" class="fm-button" type="button"></button></div>
    <div class="fm-layout">
      <div class="fm-chart">
        <svg class="fm-surface" viewBox="90 0 480 440" aria-hidden="true">
          <image href="/uk-basemap.svg" x="-120" y="-10" width="910" height="475"></image>
          <g class="fm-graticule"></g><g class="fm-corridors"></g><g class="fm-place-names"></g>
          <polyline class="fm-route-shadow"></polyline><polyline class="fm-route-line"></polyline>
          <g class="fm-markers"></g>
        </svg>
        <div class="fm-north" aria-hidden="true"><b>↑</b>N</div>
        <div class="fm-legend"><span><i></i>Fleet</span><span><i></i>Selected truck</span></div>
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
        <div id="fleet-map-sensor"><span class="fm-caption">Latest signed reading</span><p></p><small></small></div>
      </div>
    </div>`;

  const $ = selector => root.querySelector(selector);
  const svg = $('.fm-surface');
  const select = $('#fleet-map-select');
  const motion = $('#fleet-map-motion');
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
  const trucks = fleetRoutes.map(route => {
    const path = route.path.map(([lon,lat]) => point(lon,lat).join(',')).join(' ');
    addShape(corridors, 'polyline', {points:path});
    const marker = addShape(markerLayer, 'g', {'data-truck':route.id});
    addShape(marker, 'title', {}, route.id);
    addShape(marker, 'circle', {class:'fm-hit',r:8});
    addShape(marker, 'circle', {class:'fm-ring',r:6.7});
    addShape(marker, 'circle', {class:'fm-dot',r:3.8});
    select.add(new Option(route.id,route.id));
    return {route,path,marker};
  });

  let selected = trucks.find(t => t.route.id === 'TRK-072') ?? trucks[0];
  let zoomed = false;
  const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');
  let pausedAt = prefersStill.matches ? Date.now() : null;
  let visible = true;
  let timer;
  let viewScale = 1;
  const samples = new Map();
  const progress = $('.fm-progress progress');
  const percent = $('.fm-progress output');
  const origin = $('.fm-origin');
  const destination = $('.fm-destination');
  const sensor = $('#fleet-map-sensor p');
  const sampleStamp = $('#fleet-map-sensor small');
  const fmt = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC'});

  function renderSample() {
    const sample = samples.get(selected.route.id);
    if (!sample) {
      sensor.textContent = 'Request fleet readings to see the latest sample.';
      sampleStamp.textContent = '';
      return;
    }
    sensor.textContent = sample.temp.toFixed(1) + ' °C · Door ' + sample.door;
    const coords = sample.position;
    const location = coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)
      ? ' · ' + coords.lat.toFixed(3) + '°, ' + coords.lon.toFixed(3) + '°' : '';
    sampleStamp.textContent = fmt.format(new Date(sample.at)) + ' UTC' + location;
  }
  function draw() {
    const time = pausedAt ?? Date.now();
    for (const truck of trucks) {
      const pos = positionAt(truck.route, time);
      const [x, y] = point(pos.lon,pos.lat);
      truck.marker.setAttribute('transform', 'translate('+x.toFixed(2)+' '+y.toFixed(2)+') scale('+viewScale+')');
      if (truck === selected) {
        const pct = Math.round(pos.progress * 100);
        if (origin.textContent !== pos.origin) {
          origin.textContent = pos.origin;
          destination.textContent = pos.destination;
        }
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
    const truck = trucks.find(t => t.route.id === id);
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
    motion.textContent = pausedAt === null ? 'Pause motion' : 'Resume motion';
    motion.dataset.paused = String(pausedAt !== null);
    if (visible && !document.hidden) {
      draw();
      if (pausedAt === null) timer = setInterval(draw, 150);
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
  motion.addEventListener('click', () => { pausedAt = pausedAt === null ? Date.now() : null; playback(); });
  prefersStill.addEventListener('change', e => {
    if (e.matches && pausedAt === null) { pausedAt = Date.now(); playback(); }
  });
  document.addEventListener('visibilitychange', playback);
  new ResizeObserver(fitMap).observe(svg);
  new IntersectionObserver(([entry]) => {visible = entry.isIntersecting; playback();}).observe(root);
  window.addEventListener('fleet-readings', e => {
    for (const sample of e.detail) {
      if (Number.isFinite(sample.temp) && ['open','closed'].includes(sample.door) && Number.isFinite(Date.parse(sample.at))) {
        const prior = samples.get(sample.tripId);
        if (!prior || Date.parse(sample.at) >= Date.parse(prior.at)) samples.set(sample.tripId,sample);
      }
    }
    renderSample();
  });
  window.addEventListener('fleet-select', e => choose(e.detail));
  choose(selected.route.id);
  playback();
}
