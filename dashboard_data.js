window.DASH_READY = (async () => {
  const paths = ['data/candles-00.gz', 'data/candles-01.gz', 'data/candles-02.gz', 'data/candles-03.gz', 'data/candles-04.gz', 'data/candles-05.gz', 'data/candles-06.gz', 'data/candles-07.gz', 'data/candles-08.gz', 'data/candles-09.gz', 'data/candles-10.gz', 'data/candles-11.gz', 'data/candles-12.gz', 'data/candles-13.gz', 'data/candles-14.gz', 'data/candles-15.gz', 'data/candles-16.gz', 'data/candles-17.gz', 'data/candles-18.gz', 'data/candles-19.gz', 'data/candles-20.gz', 'data/candles-21.gz'];
  const parts = await Promise.all(paths.map(async path => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(path);
    return response.arrayBuffer();
  }));
  const json = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(json).json();
})();
