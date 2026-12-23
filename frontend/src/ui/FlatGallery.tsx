import type { Exhibition } from '../museum/types.ts';
import { exifLines } from './exif.ts';

/** The exhibition as a page: for phones, and for browsers that cannot draw the building. */
export function FlatGallery({ exhibition, reason }: { exhibition: Exhibition; reason: string }) {
  return (
    <main className="flat">
      <header>
        <h1>{exhibition.title}</h1>
        {exhibition.subtitle && <p className="flat-subtitle">{exhibition.subtitle}</p>}
        <p className="flat-intro">{exhibition.photos.length ? exhibition.intro : 'The exhibition is being hung. Please come back soon.'}</p>
        <p className="flat-reason">{reason}</p>
      </header>
      {exhibition.photos.map((p) => {
        const { place, gear, exposure } = exifLines(p.exif);
        return (
          <figure key={p.id}>
            <img
              src={p.src.medium} srcSet={`${p.src.medium} 1280w, ${p.src.large} 3200w`} sizes="(min-width: 900px) 860px, 100vw"
              width={p.width} height={p.height} alt={p.title || 'Untitled photograph'} loading="lazy"
              style={{ backgroundImage: `url(${p.placeholder})` }}
            />
            <figcaption>
              <strong>{p.title || 'Untitled'}</strong>
              {place && <span>{place}</span>}
              {p.caption && <span>{p.caption}</span>}
              {(gear || exposure.length > 0) && <small>{[gear, exposure.join('  ')].filter(Boolean).join(' · ')}</small>}
            </figcaption>
          </figure>
        );
      })}
    </main>
  );
}
