"use client";

import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

const sections = {
  markets: ['Mandi prices', 'Compare weekly paddy prices, inspect market records and see how forecasts performed.'],
  pilot: ['Farmer pilot', 'Enroll participants, manage consent and record what farmers report after a sale.'],
  atlas: ['Field atlas', 'Explore candidate fields and satellite imagery around Barbigha and Shekhpura.'],
  field: ['Growing conditions', 'Follow rainfall, temperature and vegetation across the study area.'],
  boundaries: ['Field boundaries', 'Compare satellite outlines with village maps and record the evidence for each field.'],
  research: ['Research lab', 'Build a longer price history and compare forecasting methods on held-out weeks.'],
  sources: ['Data sources', 'Inspect the original observations, collection dates and recent requests.'],
} as const;

export function FieldworkMasthead({tab}: {tab: keyof typeof sections}) {
  const [title, description] = sections[tab];
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [available, setAvailable] = useState(true);
  const requested = useRef<boolean | null>(null);
  const [loadFilm, setLoadFilm] = useState(false);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (navigator as Navigator & {connection?: {saveData?: boolean}}).connection;
    function applyPreference() {
      if (preference.matches || connection?.saveData) {
        requested.current = false;
        video.current?.pause();
      } else if (requested.current === null) {
        requested.current = true;
        setLoadFilm(true);
      }
    }
    applyPreference();
    preference.addEventListener('change', applyPreference);
    return () => preference.removeEventListener('change', applyPreference);
  }, []);

  function playFilm() {
    const element = video.current;
    if (element && requested.current) void element.play().catch(() => setPlaying(false));
  }

  function toggleFilm() {
    requested.current = !playing;
    if (playing) video.current?.pause();
    else if (loadFilm) playFilm();
    else setLoadFilm(true);
  }

  return <section className={'fieldwork-masthead' + (tab==='atlas'||tab==='boundaries'?' map-masthead':'')} aria-labelledby="section-title">
    <div className="masthead-copy">
      <p className="masthead-location">Bihar <span aria-hidden="true">/</span> Paddy study</p>
      <h1 id="section-title">{title}</h1>
      <p className="masthead-description">{description}</p>
    </div>
    <figure className="field-film">
      <img src="/fieldwork/paddy.webp" alt="A farmer harvesting ripe rice in Sohra, Meghalaya" fetchPriority="high"/>
      {available && loadFilm && <video ref={video} src="/fieldwork/paddy.mp4" poster="/fieldwork/paddy.webp" muted loop playsInline preload="metadata" aria-hidden="true"
        onLoadedData={playFilm} onPlaying={()=>setPlaying(true)} onPause={()=>setPlaying(false)}
        onError={()=>{setAvailable(false);setPlaying(false);}}/>}
      <figcaption>
        <a href="/fieldwork/credits.html" target="_blank" rel="noreferrer">Field film <span aria-hidden="true">↗</span></a>
        {available && <button type="button" onClick={toggleFilm} aria-label={playing?'Pause field film':'Play field film'} title={playing?'Pause field film':'Play field film'}>
          {playing?<Pause size={16}/>:<Play size={16}/>}
        </button>}
      </figcaption>
    </figure>
  </section>;
}
