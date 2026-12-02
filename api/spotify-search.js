export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const query = String(req.query?.q || '').trim().slice(0, 120);
  if (!query) return res.status(400).json({ error: 'Enter a song or artist to search.' });

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(503).json({
      error: 'Spotify search is not configured yet. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to this Vercel preview project.'
    });
  }

  try {
    const credentials = Buffer.from(clientId + ':' + clientSecret).toString('base64');
    const tokenResponse = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + credentials,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: 'grant_type=client_credentials'
    });

    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token) {
      return res.status(502).json({ error: 'Spotify authentication failed. Check the Spotify app credentials.' });
    }

    const searchUrl = new URL('https://api.spotify.com/v1/search');
    searchUrl.searchParams.set('q', query);
    searchUrl.searchParams.set('type', 'track');
    searchUrl.searchParams.set('market', 'GH');
    searchUrl.searchParams.set('limit', '10');

    const searchResponse = await fetch(searchUrl, {
      headers: { Authorization: 'Bearer ' + tokenData.access_token }
    });
    const searchData = await searchResponse.json();

    if (!searchResponse.ok) {
      return res.status(searchResponse.status === 429 ? 429 : 502).json({
        error: searchData.error?.message || 'Spotify could not complete the search.'
      });
    }

    const tracks = (searchData.tracks?.items || []).map(track => ({
      id: track.id,
      name: track.name,
      artists: (track.artists || []).map(artist => artist.name),
      album: track.album?.name || '',
      image: track.album?.images?.[1]?.url || track.album?.images?.[0]?.url || '',
      spotifyUrl: track.external_urls?.spotify || '',
      uri: track.uri,
      playable: track.is_playable !== false
    }));

    return res.status(200).json({ tracks });
  } catch (error) {
    return res.status(500).json({ error: 'Spotify search could not connect. Please try again.' });
  }
}
