// Memo v1 is ASCII hex. Each part repeats the kind, request UUID and the first
// 128 bits of SHA-256 over (version, kind, UUID, packed body), then its index/count.
export const maxFleetMemoBytes = 400;
const headerBytes = 36;
const maxBodyBytes = 2048;
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true});
const invalid = () => { throw Error('Invalid fleet memo payload or parts.'); };
const hex = bytes => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');

function tripNumber(id) {
  if (typeof id !== 'string' || !/^TRK-[0-9]{3}$/.test(id)) invalid();
  const n = Number(id.slice(4));
  if (n < 71 || n > 120) invalid();
  return n;
}
const tripName = code => 'TRK-'+String(code).padStart(3,'0');
function time(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) invalid();
  return ms;
}
function validTrips(ids, view) {
  if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length ||
      (view === 'journey' && (ids.length !== 1 || ids[0] !== 72))) invalid();
  for (const id of ids) if (id < 71 || id > 120) invalid();
}
function prefix(kind, id) {
  if ((kind !== 'request' && kind !== 'reply') || typeof id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) invalid();
  return 'c1' + (kind === 'request' ? '01' : '02') + id.replaceAll('-','');
}
function fromHex(text) {
  return Uint8Array.from(text.match(/../g), byte => parseInt(byte,16));
}
async function digest(prefixHex, body) {
  const data = new Uint8Array(18 + body.length);
  data.set(fromHex(prefixHex)); data.set(body,18);
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)).subarray(0,16));
}

function pack(kind, payload) {
  const {view,readings,history} = payload;
  if (view !== 'fleet' && view !== 'journey') invalid();
  const buf = new Uint8Array(maxBodyBytes), data = new DataView(buf.buffer);
  let offset = 0;
  buf[offset++] = view === 'journey' ? 1 : 0;
  if (kind === 'request') {
    if (payload.positions !== undefined && payload.positions !== true) invalid();
    if (payload.positions) buf[0] |= 2;
    if (!Array.isArray(payload.tripIds)) invalid();
    const ids = payload.tripIds.map(tripNumber);
    validTrips(ids,view);
    data.setFloat64(offset,time(payload.requestedAt)); offset+=8;
    buf[offset++] = ids.length; buf.set(ids,offset); offset+=ids.length;
    if (typeof payload.message !== 'string' || !payload.message.trim() || payload.message.length > 256 ||
        /[\u0000-\u001f\u007f]/.test(payload.message)) invalid();
    const message = utf8.encode(payload.message);
    if (decoder.decode(message) !== payload.message) invalid();
    buf.set(message, offset); offset+=message.length;
  } else {
    if (!Array.isArray(readings) || readings.length < 1 || readings.length > 50) invalid();
    validTrips(readings.map(s=>tripNumber(s.tripId)),view);
    if (history !== undefined && (view !== 'journey' || !Array.isArray(history) || !history.length || history.length > 5 ||
        history.some(s=>s.tripId!==readings[0].tripId))) invalid();
    const samples = history ? [...readings,...history] : readings;
    const times = samples.map(s=>time(s.at));
    const base = Math.min(...times);
    const longOffsets = Math.max(...times)-base > 0xffff;
    if (longOffsets) buf[0] |= 4;
    data.setFloat64(offset,base); offset+=8;
    buf[offset++] = readings.length; buf[offset++] = history?.length || 0;
    for (const sample of samples) {
      const {temp,door,position} = sample;
      const tenths = Math.round(temp*10);
      const delta = time(sample.at)-base;
      if (!Number.isFinite(temp) || temp < -50 || temp > 80 || temp !== tenths/10 ||
          (door !== 'open' && door !== 'closed') || delta > 0xffffffff) invalid();
      let flags = tripNumber(sample.tripId)-71;
      if (door==='open') flags |= 0x40;
      if (position !== undefined) flags |= 0x80;
      buf[offset++]=flags;
      data.setInt16(offset,tenths); offset+=2;
      if (longOffsets) { data.setUint32(offset,delta); offset+=4; }
      else { data.setUint16(offset,delta); offset+=2; }
      if (position !== undefined) {
        if (!position || !Number.isFinite(position.lat) || Math.abs(position.lat)>90 ||
            !Number.isFinite(position.lon) || Math.abs(position.lon)>180) invalid();
        data.setFloat64(offset,position.lat); data.setFloat64(offset+8,position.lon); offset+=16;
      }
    }
  }
  return buf.subarray(0,offset);
}

export async function encodeFleetMemos(kind, payload, {maxMemoBytes=maxFleetMemoBytes}={}) {
  if (!Number.isInteger(maxMemoBytes) || maxMemoBytes > maxFleetMemoBytes || maxMemoBytes < 96) invalid();
  const key = prefix(kind,payload.requestId);
  const body = pack(kind,payload), digestHex = await digest(key,body);
  const stride = Math.floor(maxMemoBytes/2) - headerBytes;
  const count = Math.ceil(body.length/stride);
  return Array.from({length:count}, (_,i) => key + digestHex + hex([i+1,count]) + hex(body.subarray(i*stride,(i+1)*stride)));
}

function unpack(kind, requestId, bytes) {
  const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let pos = 0;
  const flags = bytes[pos++], view = (flags & 1) ? 'journey' : 'fleet';
  if (flags & ~(kind === 'request' ? 3 : 5)) invalid();
  const base = data.getFloat64(pos); pos+=8;
  const count = bytes[pos++];
  let payload;
  if (kind==='request') {
    const tripIds = Array.from(bytes.subarray(pos,pos+count),tripName); pos+=count;
    payload = {requestId,requestedAt:new Date(base).toISOString(),view,tripIds,message:decoder.decode(bytes.subarray(pos))};
    if (flags & 2) payload.positions = true;
  } else {
    const numHistory=bytes[pos++], samples=[];
    if (!count || count>50 || numHistory>5) invalid();
    for (let i=0; i<count+numHistory; i++) {
      const bits=bytes[pos++], temp=data.getInt16(pos)/10; pos+=2;
      const longOffsets = Boolean(flags & 4);
      const ms=base+(longOffsets ? data.getUint32(pos) : data.getUint16(pos)); pos+=longOffsets ? 4 : 2;
      const sample={tripId:tripName(71+(bits&0x3f)),at:new Date(ms).toISOString(),temp,door:bits&0x40?'open':'closed'};
      if (bits&0x80) {
        sample.position={lat:data.getFloat64(pos),lon:data.getFloat64(pos+8)}; pos+=16;
      }
      samples.push(sample);
    }
    if (pos!==bytes.length) invalid();
    payload={requestId,view,readings:samples.slice(0,count)};
    if (numHistory) payload.history=samples.slice(count);
  }
  // Replay encoder validation, including canonical times, field limits, and the fleet roster.
  const canonical = pack(kind,payload);
  if (canonical.length!==bytes.length || !canonical.every((b,i)=>b===bytes[i])) invalid();
  return payload;
}

export async function decodeFleetMemos(parts, {includeMessageHex=false}={}) {
  if (!Array.isArray(parts) || !parts.length || parts.length>255) invalid();
  let common;
  const ordered = new Map();
  for (const part of parts) {
    if (typeof part!=='string' || part.length<=headerBytes*2 || part.length>maxFleetMemoBytes ||
        part.length%2 || !/^c10[12][0-9a-f]+$/.test(part)) invalid();
    common ??= part.slice(0,68);
    if (!part.startsWith(common) || parseInt(part.slice(70,72),16)!==parts.length) invalid();
    const index = parseInt(part.slice(68,70),16);
    if (!index || index>parts.length || ordered.has(index)) invalid();
    ordered.set(index,part.slice(72));
  }
  const id=common.slice(4,36);
  const requestId=[id.slice(0,8),id.slice(8,12),id.slice(12,16),id.slice(16,20),id.slice(20)].join('-');
  const kind=common.slice(2,4)==='01'?'request':'reply';
  const key=prefix(kind,requestId);
  let bodyHex='';
  for(let i=1; i<=parts.length; i++) bodyHex+=ordered.get(i);
  if (bodyHex.length>maxBodyBytes*2) invalid();
  const body=fromHex(bodyHex);
  if (await digest(key,body)!==common.slice(36)) invalid();
  const payload = unpack(kind,requestId,body);
  // The request ends with its UTF-8 message. Slice the actual reassembled bytes for the visualizer.
  if (includeMessageHex && kind === 'request') {
    return {kind,payload,messageHex:bodyHex.slice(-utf8.encode(payload.message).length * 2)};
  }
  return {kind,payload};
}
