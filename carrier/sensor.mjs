import { fleetRoutes, positionAt } from '../public/fleet-routes.mjs';

const routes = new Map(fleetRoutes.map(route => [route.id, route]));
const cycleSeconds = 600;

// Return-air temperature rises while a door is open and falls after it closes.
function doorWarming(secondsSinceOpen, openSeconds, coolingSeconds) {
  if (secondsSinceOpen < openSeconds) return secondsSinceOpen / openSeconds;
  return Math.exp(-(secondsSinceOpen - openSeconds) / coolingSeconds);
}

export function readSensor(tripId, now = Date.now(), positions = false) {
  const route = routes.get(tripId);
  if (!route) throw Error('Unknown sensor');
  const second = ((now / 1000) % cycleSeconds + cycleSeconds) % cycleSeconds;
  let temp, door;
  if (tripId === 'TRK-071') {
    const sinceOpen = (second + cycleSeconds - 220) % cycleSeconds;
    door = sinceOpen < 70 ? 'open' : 'closed';
    temp = 4.2 + 4.2 * doorWarming(sinceOpen, 70, 65);
  } else if (tripId === 'TRK-072') {
    door = 'closed';
    const warming = second < 420 ? second / 420 : (cycleSeconds - second) / 180;
    temp = 4.8 + 4.2 * warming;
  } else {
    const number = Number(tripId.slice(4));
    const sinceOpen = (second + number * 37) % cycleSeconds;
    const openSeconds = 30 + (number % 5) * 6;
    door = sinceOpen < openSeconds ? 'open' : 'closed';
    const refrigeration = 0.35 * Math.sin(2 * Math.PI * sinceOpen / 120);
    temp = 3 + (number % 9) / 4 + refrigeration + 2.6 * doorWarming(sinceOpen, openSeconds, 55);
  }
  const reading = { tripId, at: new Date(now).toISOString(), temp: Number(temp.toFixed(1)), door };
  if (positions) {
    const { lat, lon } = positionAt(route, now);
    reading.position = { lat, lon };
  }
  return reading;
}
