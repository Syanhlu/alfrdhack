import { fleetRoutes, positionAt } from '../public/fleet-routes.mjs';

const routes = new Map(fleetRoutes.map(route => [route.id, route]));

// A one-minute loop simulates a stop on 071 and sustained closed-door warming on 072.
export function readSensor(tripId, now = Date.now(), positions = false) {
  const route = routes.get(tripId);
  if (!route) throw Error('Unknown sensor');
  const second = (now / 1000) % 60;
  let temp, door;
  if (tripId === 'TRK-071') {
    door = second < 10 ? 'open' : 'closed';
    temp = second < 10 ? 4.2 + 0.36 * second : 4.2 + 3.6 * Math.exp(-(second - 10) / 9);
  } else if (tripId === 'TRK-072') {
    door = 'closed';
    temp = 7.1 + 1.1 * second / 60;
  } else {
    const number = Number(tripId.slice(4));
    const cycle = (second + number * 7) % 60;
    door = cycle < 4 ? 'open' : 'closed';
    temp = 3 + (number % 9) / 4 + Math.sin(cycle * Math.PI / 30) * 0.5 + (cycle < 8 ? 1 : 0);
  }
  const reading = { tripId, at: new Date(now).toISOString(), temp: Number(temp.toFixed(1)), door };
  if (positions) {
    const { lat, lon } = positionAt(route, now);
    reading.position = { lat, lon };
  }
  return reading;
}
