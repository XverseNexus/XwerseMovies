// api/share.js — link preview ("rich card") for a shared title.
//
// WhatsApp / Telegram / Instagram / Facebook / X read the OG tags of a link WITHOUT running
// JavaScript, so the static Home page can only ever show one generic card. This function
// answers  https://xwersemovies.bond/s/<movie|tv>/<tmdb id>  (see vercel.json rewrite)
// with a tiny HTML page whose title / description / image are THAT title's, and which sends
// real visitors straight on to the title's details on Home.
//   Also: /watch/tv/<id>/s<N>e<M> (episode link) and /Home?t=<id>&type=… when opened by a link-preview bot
//   (see the rewrites in vercel.json), so a pasted episode link shows THAT episode.
//
// Optional env vars: SITE_URL (default https://xwersemovies.bond), TMDB_API_KEY
// (defaults to the same public key the website already uses in xwerse-config.js).

const DEFAULT_TMDB_KEY = 'cf25940d9a3514c67d8dbbfe9d6c00dc';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

module.exports = async function handler(req, res) {
  const SITE = String(process.env.SITE_URL || 'https://xwersemovies.bond').replace(/\/+$/, '');
  const KEY  = process.env.TMDB_API_KEY || DEFAULT_TMDB_KEY;

  const rawT = String(req.query?.t || '');
  let   id   = /^\d{1,9}$/.test(rawT) ? rawT : null;
  let   type = req.query?.type === 'tv' ? 'tv' : 'movie';
  const ref  = /^[A-Za-z0-9]{4,16}$/.test(String(req.query?.ref || '')) ? String(req.query.ref) : '';   // partner program code
  const epm  = String(req.query?.ep || '').match(/^s(\d{1,3})e(\d{1,4})$/i);                          // /watch/tv/<id>/s20e90
  let season = epm ? parseInt(epm[1], 10) : 0, episode = epm ? parseInt(epm[2], 10) : 0;

  let target = `${SITE}/Home`;
  let title = 'XwerseMovies';
  let desc  = 'Stream trending movies, TV shows and Bollywood hits — anytime, anywhere on XwerseMovies.';
  let image = `${SITE}/og-image.png`;
  let imgW = 1200, imgH = 630;
  let canonical = SITE + '/';
  let ogType = 'video.movie';
  let dbRow = null;

  // a title that only exists in our own database (/watch/movie/id-123): find its TMDB id (or use our own poster)
  const mdb = rawT.match(/^id-(\d{1,9})$/);
  if (mdb && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/movies?id=eq.${mdb[1]}&select=*&limit=1`, {
        headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
        signal: AbortSignal.timeout(5000),
      });
      const rows = r.ok ? await r.json() : [];
      if (rows[0]) {
        dbRow = rows[0];
        type = dbRow.type === 'tv' ? 'tv' : 'movie';
        if (dbRow.tmdb_id) id = String(dbRow.tmdb_id);
      }
    } catch (e) { console.error('share: db lookup failed', e && e.message); }
  }
  if (type !== 'tv') { season = 0; episode = 0; }

  const cut = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 3).replace(/\s+\S*$/, '') + '…' : t; };
  const tm = async (path) => {
    const r = await fetch(`https://api.themoviedb.org/3/${path}${path.includes('?') ? '&' : '?'}api_key=${KEY}&language=en-US`, { signal: AbortSignal.timeout(6000) });
    return r.ok ? r.json() : null;
  };

  if (id) {
    const ep = episode ? `s${season}e${episode}` : '';
    target = ep ? `${SITE}/watch/tv/${id}/${ep}${ref ? '?ref=' + ref : ''}` : `${SITE}/Home?t=${id}&type=${type}${ref ? '&ref=' + ref : ''}`;
    canonical = ep ? `${SITE}/watch/tv/${id}/${ep}` : `${SITE}/s/${type}/${id}`;
    try {
      const d = await tm(`${type}/${id}`);
      if (d) {
        const name = d.title || d.name;
        if (name) {
          const year = String(d.release_date || d.first_air_date || '').slice(0, 4);
          const rating = d.vote_average ? `⭐ ${d.vote_average.toFixed(1)}` : '';
          const genres = (d.genres || []).slice(0, 3).map((g) => g.name).join(', ');
          title = `${name}${year ? ` (${year})` : ''} • XwerseMovies`;
          const meta = [rating, type === 'tv' ? 'TV Show' : 'Movie', genres].filter(Boolean).join(' • ');
          desc = [meta, cut(d.overview, 180)].filter(Boolean).join(' — ') || desc;
          if (d.backdrop_path)    { image = `https://image.tmdb.org/t/p/w1280${d.backdrop_path}`; imgW = 1280; imgH = 720; }
          else if (d.poster_path) { image = `https://image.tmdb.org/t/p/w780${d.poster_path}`;    imgW = 780;  imgH = 1170; }
          if (type === 'tv') ogType = 'video.tv_show';

          // a specific episode → the EPISODE's own name, story and still picture (falls back to the show)
          if (episode) {
            ogType = 'video.episode';
            const tag = `S${season} E${episode}`;
            title = `${name} ${tag} • XwerseMovies`;
            desc = [`📺 Season ${season} • Episode ${episode}`, rating, genres].filter(Boolean).join(' • ');
            try {
              const e = await tm(`tv/${id}/season/${season}/episode/${episode}`);
              if (e && (e.name || e.overview)) {
                title = `${name} ${tag}${e.name ? ' — ' + e.name : ''} • XwerseMovies`;
                const bits = [`📺 Season ${season} • Episode ${episode}`, e.runtime ? e.runtime + ' min' : '', rating].filter(Boolean).join(' • ');
                desc = [bits, cut(e.overview || d.overview, 180)].filter(Boolean).join(' — ');
                if (e.still_path) { image = `https://image.tmdb.org/t/p/original${e.still_path}`; imgW = 1280; imgH = 720; }
              }
            } catch (x) { console.error('share: episode lookup failed', x && x.message); }
          }
        }
      }
    } catch (e) {
      console.error('share: TMDB lookup failed', e && e.message);
    }
  } else if (dbRow) {
    title = `${dbRow.title}${dbRow.year ? ` (${dbRow.year})` : ''} • XwerseMovies`;
    desc = cut(dbRow.description, 180) || desc;
    const im = dbRow.backdrop_url || dbRow.poster_url;
    if (im) { image = im; imgW = 1280; imgH = 720; }
  }

  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="XwerseMovies">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="${imgW}">
<meta property="og:image:height" content="${imgH}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:locale" content="en_IN">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(image)}">
<meta http-equiv="refresh" content="0;url=${esc(target)}">
<style>body{margin:0;background:#000;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh}a{color:#e50914}</style>
</head><body>
<p>Opening XwerseMovies… <a href="${esc(target)}">Tap here if nothing happens</a></p>
<script>location.replace(${JSON.stringify(target)});</script>
</body></html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  res.status(200).send(html);
};
