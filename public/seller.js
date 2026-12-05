import { mountLiveFleet } from './live-fleet.js';
import './fleet-reports.js';
import './fleet-map.js';
import './fleet-memos.js';

const monitor=mountLiveFleet({submit:()=>monitor.run('fleet')});
