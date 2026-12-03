export default async function handler(req, res) {
  // TTR runs both as a website and inside an Android Capacitor WebView.
  // The Android app has a different origin, so allow its public read-only search request.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const query = String(req.query?.q || '').trim().slice(0, 120);
  if (!query) return res.status(400).json({ error: 'Enter a song or artist to search.' });

  const apiKey = process.env.YOUTUBE_DATA_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'YouTube search is not configured yet. Add YOUTUBE_DATA_API_KEY to this Vercel preview project.'
    });
  }

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('q', query);
    url.searchParams.set('type', 'video');
    url.searchParams.set('videoEmbeddable', 'true');
    url.searchParams.set('videoSyndicated', 'true');
    url.searchParams.set('regionCode', 'GH');
    url.searchParams.set('relevanceLanguage', 'en');
    url.searchParams.set('maxResults', '12');
    url.searchParams.set('safeSearch', 'moderate');
    url.searchParams.set('key', apiKey);

    const response = await fetch(url);
    const data = await response.json();

    if (!response.ok) {
      const reason = data.error?.errors?.[0]?.reason;
      const message = reason === 'quotaExceeded'
        ? 'YouTube search quota has been used up for today. Try again tomorrow.'
        : data.error?.message || 'YouTube could not complete the search.';
      return res.status(response.status === 403 ? 429 : 502).json({ error: message });
    }

    const videos = (data.items || [])
      .filter(item => item.id?.videoId)
      .map(item => ({
        id: item.id.videoId,
        title: item.snippet?.title || 'Untitled video',
        channelTitle: item.snippet?.channelTitle || 'Unknown channel',
        description: item.snippet?.description || '',
        thumbnail: item.snippet?.thumbnails?.medium?.url ||
          item.snippet?.thumbnails?.default?.url || ''
      }));

    return res.status(200).json({ videos });
  } catch {
    return res.status(500).json({ error: 'YouTube search could not connect. Please try again.' });
  }
}
