import { UserError } from '../utils/text.js';
import { validateUrl } from './downloader.js';

async function getJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch {
    throw new UserError('The online service did not respond. Try again later.');
  }
}

export async function weather(place) {
  const geo = await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(place)}`);
  const spot = geo.results?.[0];
  if (!spot) throw new UserError('Place not found.');
  const data = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${spot.latitude}&longitude=${spot.longitude}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m&timezone=auto');
  const now = data.current;
  return `🌤️ *${spot.name}, ${spot.country}*\nTemperature: ${now.temperature_2m}°C (feels ${now.apparent_temperature}°C)\n`
    + `Humidity: ${now.relative_humidity_2m}%\nRain: ${now.precipitation} mm\nWind: ${now.wind_speed_10m} km/h\nData: Open-Meteo`;
}

export async function shorten(input) {
  const url = await validateUrl(input);
  const data = await getJson(`https://is.gd/create.php?format=json&url=${encodeURIComponent(url)}`);
  if (!data.shorturl) throw new UserError(data.errormessage || 'Could not shorten that link.');
  return data.shorturl;
}
