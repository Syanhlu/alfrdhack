// Approximate UK freight corridors. Each pair is [longitude, latitude].
const places = {
  Faversham:[0.892,51.315], Dartford:[0.216,51.443], 'New Covent Garden Market':[-0.137,51.478],
  Wisbech:[0.159,52.666], Cambridge:[0.121,52.205], Stevenage:[-0.202,51.904],
  Spalding:[-0.152,52.788], Peterborough:[-0.24,52.57], Doncaster:[-1.129,53.523],
  London:[-0.128,51.507], Reading:[-0.979,51.454], Swindon:[-1.781,51.556],
  Bristol:[-2.588,51.454], Cardiff:[-3.179,51.482], Newport:[-3.0,51.588],
  Swansea:[-3.944,51.622], Carmarthen:[-4.305,51.857], Haverfordwest:[-4.969,51.802],
  Hereford:[-2.716,52.057], Gloucester:[-2.239,51.864], Worcester:[-2.221,52.193],
  Banbury:[-1.34,52.062], Oxford:[-1.258,51.752], Birmingham:[-1.89,52.486],
  Coventry:[-1.511,52.407], Northampton:[-0.902,52.241], Leicester:[-1.134,52.636],
  Nottingham:[-1.15,52.955], Lincoln:[-0.537,53.231], Sheffield:[-1.471,53.381],
  Leeds:[-1.55,53.80], York:[-1.082,53.959], Hull:[-0.337,53.746],
  Manchester:[-2.242,53.481], Warrington:[-2.597,53.39], Liverpool:[-2.978,53.408],
  Preston:[-2.704,53.764], Lancaster:[-2.801,54.047], Penrith:[-2.755,54.664],
  Carlisle:[-2.939,54.892], Chester:[-2.89,53.191], Bangor:[-4.129,53.228],
  Colwyn:[-3.727,53.293], Holyhead:[-4.632,53.309], Stoke:[-2.18,53.003],
  Shrewsbury:[-2.754,52.707], Wrexham:[-2.991,53.043], Darlington:[-1.553,54.523],
  Durham:[-1.575,54.776], Newcastle:[-1.613,54.978], Alnwick:[-1.707,55.413],
  Berwick:[-2.007,55.771], Dunbar:[-2.518,55.997], Edinburgh:[-3.188,55.953],
  Glasgow:[-4.252,55.861], Stirling:[-3.937,56.116], Perth:[-3.436,56.396],
  Dundee:[-2.971,56.462], Forfar:[-2.89,56.644], Stonehaven:[-2.212,56.964],
  Aberdeen:[-2.095,57.15], Huntly:[-2.784,57.448], Elgin:[-3.31,57.649],
  Inverness:[-4.224,57.478], Aviemore:[-3.823,57.193], Pitlochry:[-3.735,56.703],
  Moffat:[-3.442,55.333], Douglas:[-3.849,55.557], Dumfries:[-3.61,55.071],
  Belfast:[-5.93,54.597], Antrim:[-6.211,54.717], Ballymena:[-6.282,54.865],
  Coleraine:[-6.669,55.133], Derry:[-7.31,54.998], Dungiven:[-6.92,54.926],
  Lisburn:[-6.046,54.511], Portadown:[-6.444,54.422], Dungannon:[-6.768,54.505],
  Omagh:[-7.31,54.6], Newry:[-6.34,54.175], Banbridge:[-6.269,54.35],
  Truro:[-5.052,50.263], Bodmin:[-4.718,50.472], Launceston:[-4.36,50.636],
  Exeter:[-3.533,50.719], Taunton:[-3.1,51.015], Plymouth:[-4.143,50.376],
  NewtonAbbot:[-3.61,50.53], Yeovil:[-2.633,50.943], Salisbury:[-1.797,51.069],
  Southampton:[-1.404,50.91], Portsmouth:[-1.089,50.803], Chichester:[-0.779,50.836],
  Brighton:[-0.138,50.822], Crawley:[-0.187,51.11], Winchester:[-1.31,51.063],
  Basingstoke:[-1.087,51.267], Norwich:[1.298,52.63], Thetford:[0.749,52.415],
  Ipswich:[1.156,52.056], Colchester:[0.902,51.892], Chelmsford:[0.47,51.736],
};

const corridors = [
  'Faversham/Dartford/New Covent Garden Market',
  'Wisbech/Cambridge/Stevenage/New Covent Garden Market',
  'Spalding/Peterborough/Leicester/Birmingham',
  'Norwich/Thetford/Cambridge', 'Ipswich/Colchester/Chelmsford/London',
  'Truro/Bodmin/Launceston/Exeter', 'Plymouth/NewtonAbbot/Exeter/Taunton/Bristol',
  'Taunton/Yeovil/Salisbury/Southampton', 'Portsmouth/Chichester/Brighton',
  'Brighton/Crawley/London', 'Southampton/Winchester/Basingstoke/Reading',
  'Reading/Swindon/Bristol', 'Oxford/Banbury/Coventry', 'Bristol/Gloucester/Worcester/Birmingham',
  'Haverfordwest/Carmarthen/Swansea/Cardiff', 'Swansea/Cardiff/Newport/Bristol',
  'Hereford/Worcester/Birmingham', 'Holyhead/Bangor/Colwyn/Chester',
  'Chester/Wrexham/Shrewsbury', 'Liverpool/Warrington/Manchester',
  'Manchester/Stoke/Birmingham', 'Preston/Lancaster/Penrith/Carlisle',
  'Northampton/Leicester/Nottingham', 'Sheffield/Doncaster/Hull',
  'Lincoln/Doncaster/Leeds', 'York/Leeds/Manchester', 'Leeds/Darlington/Durham/Newcastle',
  'Newcastle/Alnwick/Berwick/Dunbar/Edinburgh', 'Carlisle/Moffat/Douglas/Glasgow',
  'Dumfries/Carlisle/Penrith', 'Glasgow/Stirling/Perth', 'Edinburgh/Stirling/Glasgow',
  'Dundee/Perth/Stirling', 'Aberdeen/Stonehaven/Forfar/Dundee',
  'Inverness/Aviemore/Pitlochry/Perth', 'Aberdeen/Huntly/Elgin/Inverness',
  'Belfast/Antrim/Ballymena/Coleraine', 'Derry/Dungiven/Antrim/Belfast',
  'Omagh/Dungannon/Portadown/Lisburn', 'Newry/Banbridge/Lisburn/Belfast',
  'Cardiff/Newport/Gloucester', 'Faversham/Dartford/Chelmsford/Colchester',
  'Spalding/Peterborough/Cambridge', 'Hull/Doncaster/Sheffield/Nottingham',
  'Leicester/Coventry/Birmingham/Stoke', 'Liverpool/Warrington/Preston',
  'Edinburgh/Dunbar/Berwick', 'Exeter/Taunton/Bristol/Gloucester',
  'Oxford/Swindon/Bristol/Newport', 'Darlington/Durham/Newcastle/Alnwick',
];

export const fleetRoutes = corridors.map((corridor, i) => {
  const names = corridor.split('/');
  const path = names.map(name => places[name]);
  const km = [0];
  for (let p = 1; p < path.length; p++) {
    const [x, y] = path[p - 1], [xx, yy] = path[p];
    const east = (xx - x) * Math.cos((y + yy) * Math.PI / 360);
    km.push(km[p - 1] + 111.2 * Math.hypot(east, yy - y));
  }
  return {
    id: 'TRK-' + String(71 + i).padStart(3, '0'), origin: names[0], destination: names.at(-1),
    path, km, phase: (i * 0.61803398875) % 1, durationMs: Math.round(km.at(-1) * 600),
  };
});

// Shuttle back after delivery so a replay never jumps between two depots.
// Both the Pi and the map use UTC time and the same accelerated journey clock.
export function positionAt(route, epochMs) {
  const legs = (epochMs - Date.UTC(2026, 11, 5)) / route.durationMs + route.phase;
  const t = ((legs % 2) + 2) % 2;
  const returning = t >= 1;
  const progress = returning ? t - 1 : t;
  const along = (returning ? 1 - progress : progress) * route.km.at(-1);
  let i = 1;
  while (i < route.km.length - 1 && along > route.km[i]) i++;
  const f = (along - route.km[i - 1]) / (route.km[i] - route.km[i - 1]);
  const [x, y] = route.path[i - 1], [xx, yy] = route.path[i];
  return {
    lon: x + f * (xx - x), lat: y + f * (yy - y), progress,
    origin: returning ? route.destination : route.origin, destination: returning ? route.origin : route.destination,
  };
}
