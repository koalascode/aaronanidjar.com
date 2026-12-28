import type { ImageMetadata } from 'astro';
import places from '../data/places.json';
import iceland from '../assets/photos/icelandfinal-6.jpg';
import hawaii from '../assets/photos/hawaiibestphotos4.jpg';
import acadia from '../assets/photos/acadiafinal-12.jpg';
import utah from '../assets/photos/arizonafinal-16.jpg';
import cr from '../assets/photos/crfinal-13.jpg';
import assateague from '../assets/photos/assateaguefinal-14.jpg';

// The picture that hangs in the photos room for each place.
const covers: Record<string, ImageMetadata> = { iceland, hawaii, acadia, utah, cr, assateague };
export const allPlaces = places.map((p) => ({ ...p, cover: covers[p.slug] }));
