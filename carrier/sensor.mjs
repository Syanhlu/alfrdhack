// A one-minute loop simulates a stop on 071 and sustained closed-door warming on 072.
export function readSensor(tripId, now = Date.now()) {
  const second = (now / 1000) % 60;
  let temp, door;
  if (tripId === 'TRK-071') {
    door = second < 10 ? 'open' : 'closed';
    temp = second < 10 ? 4.2 + 0.36 * second : 4.2 + 3.6 * Math.exp(-(second - 10) / 9);
  } else if (tripId === 'TRK-072') {
    door = 'closed';
    temp = 7.1 + 1.1 * second / 60;
  } else throw Error('Unknown sensor');
  return { tripId, at: new Date(now).toISOString(), temp: Number(temp.toFixed(1)), door };
}
