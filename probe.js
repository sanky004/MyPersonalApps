fetch('https://ibjarates.com/', { headers: { 'user-agent': 'Mozilla/5.0' } })
  .then((r) => r.text())
  .then((t) => {
    const re = /href="([^"]*(?:30Days|Previous|History|Rate|Archive)[^"]*)"/gi;
    let m;
    const seen = new Set();
    while ((m = re.exec(t))) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        console.log(m[1]);
      }
    }
  });
